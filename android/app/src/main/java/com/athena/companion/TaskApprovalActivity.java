package com.athena.companion;

import android.app.*;
import android.os.*;
import android.content.*;
import android.widget.*;
import org.json.*;
import java.util.concurrent.*;

/** A notification tap opens this small visible window, never a background launcher. */
public final class TaskApprovalActivity extends Activity {
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private volatile boolean resumed,focused;
    private boolean started,approve;
    private TaskTicket ticket;
    private TextView text;
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        getWindow().setFlags(8192,8192);
        text=new TextView(this);text.setPadding(32,48,32,32);text.setTextSize(17);
        setContentView(text);
        Intent i=getIntent();
        ticket=new TaskTicket(i.getStringExtra("id"),i.getStringExtra("target"),i.getStringExtra("kind"),
          i.getStringExtra("app"),i.getStringExtra("pkg"),i.getLongExtra("expires",0),i.getIntExtra("matches",0),i.getStringExtra("mode"),i.getStringExtra("engine"));
        approve=i.getBooleanExtra("approve",false);
        text.setText("Athena: "+(approve?"Approving ":"Denying ")+ticket.app);
        if(saved!=null){started=true;text.setText("Approval interrupted. Check task status before retrying.");}
    }
    @Override protected void onResume(){super.onResume();resumed=true;begin();}
    @Override protected void onPause(){resumed=false;super.onPause();}
    @Override public void onWindowFocusChanged(boolean value){super.onWindowFocusChanged(value);focused=value;begin();}
    private boolean visible(){
        return resumed&&focused&&!isFinishing()&&!isDestroyed()&&!getSystemService(KeyguardManager.class).isDeviceLocked();
    }
    private void begin(){
        if(started||!visible()||ticket==null)return;
        started=true;worker.execute(()->execute());
    }
    private void showResult(String message){
        main.post(()->{
            try{RequestAlerts.result(this,ticket.id,message);}catch(RuntimeException ignored){}
            if(!isDestroyed()){
                text.setText(message);
                if(visible()){
                    // Keep an in-app receipt when notifications are disabled.
                    text.append("\n\nTap to close.");
                    text.setOnClickListener(v->finish());
                }else finish();
            }
        });
    }
    private boolean samePlan(JSONObject r){
        JSONObject p=r.optJSONObject("game");
        return !ticket.game()||p!=null&&ticket.planMatches(p.optInt("matches"),p.optString("mode"),p.optString("engine",""));
    }
    private String resolved(){return ticket.builtin()?getPackageName():AppLauncher.resolve(this,ticket.app);}
    private void execute(){
        String key=null,nonce=null;
        try{
            key=new DeviceVault(this).load();
            if(!LaunchPolicy.token(key)||!ticket.queued(LaunchPolicy.id(key),System.currentTimeMillis()))
                throw new SecurityException("Expired or wrong device");
            JSONArray rows=AthenaApi.call(key,"android/tasks",AthenaApi.obj("action","list")).getJSONArray("tasks");
            JSONObject fresh=null;
            for(int n=0;n<Math.min(32,rows.length());n++){
                JSONObject r=rows.getJSONObject(n);
                if(ticket.matches(r.optString("id"),r.optString("target"),r.optString("kind"),r.optString("app"),r.optLong("expiresAt"))&&samePlan(r)&&
                  "queued".equals(r.optString("status")))fresh=r;
            }
            if(fresh==null||!ticket.queued(LaunchPolicy.id(key),System.currentTimeMillis())||!resumed||!focused)
                throw new SecurityException("No fresh approval");
            if(!approve){
                JSONObject result=AthenaApi.call(key,"android/tasks",AthenaApi.obj("action","decline","id",ticket.id,"consent",true)).getJSONObject("task");
                if(!ticket.id.equals(result.optString("id"))||!"declined".equals(result.optString("status")))throw new SecurityException("Invalid receipt");
                showResult(ticket.app+": request denied.");return;
            }
            if(!ticket.exactPackage(resolved())){showResult(ticket.app+": no exact installed launcher; request not claimed.");return;}
            JSONObject response=AthenaApi.call(key,"android/tasks",AthenaApi.obj("action","claim","id",ticket.id,"consent",true));
            nonce=response.optString("claim");
            JSONObject claimed=response.getJSONObject("task");
            if(!nonce.matches("[a-f0-9]{64}")||!ticket.matches(claimed.optString("id"),claimed.optString("target"),claimed.optString("kind"),claimed.optString("app"),claimed.optLong("expiresAt"))||
                !samePlan(claimed)||!"claimed".equals(claimed.optString("status")))throw new SecurityException("Invalid claim");
            if(ticket.game()){
                final String claim=nonce,approvedKey=key;
                main.post(()->{
                    try{
                        if(!visible()||!approvedKey.equals(new DeviceVault(this).load())||
                           !ticket.queued(LaunchPolicy.id(approvedKey),System.currentTimeMillis())||
                           !ticket.exactPackage(resolved()))throw new SecurityException();
                        Intent session=new Intent(this,GameSessionActivity.class)
                          .putExtra("id",ticket.id).putExtra("target",ticket.target).putExtra("app",ticket.app)
                          .putExtra("pkg",ticket.pkg).putExtra("matches",ticket.matches).putExtra("mode",ticket.mode).putExtra("engine",ticket.engine)
                          .putExtra("claim",claim);
                        RequestAlerts.cancel(this,ticket.id);
                        startActivity(session);finish();
                    }catch(Exception e){showResult("Game tracking handoff interrupted; inspect task status before retrying.");}
                });
                return;
            }
            final String approvedKey=key;
            FutureTask<String> action=new FutureTask<>(()->{
                if(!visible()||!approvedKey.equals(new DeviceVault(this).load())||
                  !ticket.queued(LaunchPolicy.id(approvedKey),System.currentTimeMillis()))return "failed";
                if(!ticket.exactPackage(resolved()))return "not_verified";
                if("application_readiness".equals(ticket.kind))return "found";
                return AppLauncher.launch(this,ticket.pkg)?"launch_requested":"not_verified";
            });
            main.post(action);
            String outcome;
            try{outcome=action.get(15,TimeUnit.SECONDS);}catch(Exception e){action.cancel(false);showResult(ticket.app+": execution outcome uncertain. Check the phone; do not automatically retry.");return;}
            JSONObject result=AthenaApi.call(key,"android/tasks",AthenaApi.obj("action","finish","id",ticket.id,"claim",nonce,
              "outcome",AthenaApi.obj("status",outcome))).getJSONObject("task");
            if(!ticket.id.equals(result.optString("id"))||result.optJSONObject("outcome")==null||
               !outcome.equals(result.getJSONObject("outcome").optString("status")))throw new SecurityException("Unconfirmed result");
            String detail="launch_requested".equals(outcome)?"Launch requested; Android accepted the intent, not proof the app loaded.":
              "found".equals(outcome)?"Installed launchable app found.":
              "not_verified".equals(outcome)?"Could not open the exact installed app. Check the launcher name/package.":"Approval interrupted; no launch confirmed.";
            showResult(ticket.app+": "+detail);
        }catch(Exception e){
            showResult(ticket.app+": "+(nonce==null?"Request expired, denied, unavailable or interrupted. Refresh requests.":"Result not confirmed. Check Athena device tasks; do not retry automatically."));
        }
    }
    @Override protected void onDestroy(){worker.shutdown();super.onDestroy();}
}
