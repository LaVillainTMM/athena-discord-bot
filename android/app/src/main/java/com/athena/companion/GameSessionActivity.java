package com.athena.companion;

import android.app.*;
import android.os.*;
import android.content.*;
import android.widget.*;
import org.json.*;
import java.util.concurrent.*;

/** Visible, owner-operated match tracker. No external screen capture, injected input or automatic matches. */
public final class GameSessionActivity extends Activity {
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private String id,target,app,pkg,claim,mode,engine;
    private int requested,reported;
    private boolean resumed,busy,ended,loaded,playing,builtin,autoStart;
    private TextView status;
    private Button open,win,loss,draw,stop,refresh;
    @Override public void onCreate(Bundle b){
        super.onCreate(b);getWindow().setFlags(8192,8192);
        Intent i=getIntent();
        id=i.getStringExtra("id");target=i.getStringExtra("target");app=i.getStringExtra("app");
        pkg=i.getStringExtra("pkg");claim=i.getStringExtra("claim");mode=i.getStringExtra("mode");requested=i.getIntExtra("matches",0);engine=i.getStringExtra("engine");if(engine==null)engine="";
        builtin="builtin_practice".equals(engine)&&"Athena Practice".equals(app);autoStart=builtin&&b==null;
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setPadding(28,40,28,30);
        status=new TextView(this);status.setTextSize(18);root.addView(status);
        open=button(root,builtin?"Play remaining practice matches":"Open game",()->{if(builtin){playing=true;practice();}else operation("open","");});
        win=button(root,"Report win",()->confirm("win"));
        loss=button(root,"Report loss",()->confirm("loss"));
        draw=button(root,"Report draw",()->confirm("draw"));
        refresh=button(root,"Refresh progress",()->operation("refresh",""));
        stop=button(root,"Stop session",()->{playing=false;operation("stop","");});
        ScrollView scroll=new ScrollView(this);scroll.addView(root);setContentView(scroll);
        if(id==null||!id.matches("[a-f0-9]{24}")||target==null||!target.matches("[a-f0-9]{24}")||
           claim==null||!claim.matches("[a-f0-9]{64}")||!LaunchPolicy.appName(app)||pkg==null||
           !new TaskTicket(id,target,"mobile_game_tracking",app,pkg,0,requested,mode,engine).planValid()){
            ended=true;status.setText("Invalid game session.");
        }else status.setText("Checking approved session…");
        buttons();
    }
    private Button button(LinearLayout r,String label,Runnable a){Button b=new Button(this);b.setText(label);b.setOnClickListener(v->a.run());r.addView(b);return b;}
    private void buttons(){
        boolean active=loaded&&!busy&&!ended;
        open.setEnabled(active&&!playing);win.setEnabled(active&&!builtin);loss.setEnabled(active&&!builtin);draw.setEnabled(active&&!builtin);
        stop.setEnabled(active);refresh.setEnabled(!busy&&!ended&&!playing&&id!=null);
    }
    private void confirm(String outcome){
        if(!loaded||busy||ended||builtin)return;
        new AlertDialog.Builder(this).setTitle("Report completed match "+(reported+1))
          .setMessage("Confirm you personally completed this match: "+outcome+". This is your report, not automatic game verification.")
          .setNegativeButton("Cancel",null).setPositiveButton("Report",(d,w)->operation("match",outcome)).show();
    }
    @Override protected void onResume(){super.onResume();resumed=true;if(!ended)operation("refresh","");}
    @Override protected void onPause(){resumed=false;playing=false;autoStart=false;super.onPause();}
    private JSONObject find(String key)throws Exception{
        JSONArray rows=AthenaApi.call(key,"android/tasks",AthenaApi.obj("action","list")).getJSONArray("tasks");
        for(int n=0;n<Math.min(32,rows.length());n++){
            JSONObject r=rows.getJSONObject(n),p=r.optJSONObject("game");
            if(id.equals(r.optString("id"))&&target.equals(r.optString("target"))&&app.equals(r.optString("app"))&&
               "mobile_game_tracking".equals(r.optString("kind"))&&p!=null&&requested==p.optInt("matches")&&mode.equals(p.optString("mode"))&&engine.equals(p.optString("engine","")))return r;
        }
        throw new SecurityException("Session unavailable");
    }
    private boolean active(JSONObject r){return "claimed".equals(r.optString("status"))&&r.optLong("sessionExpiresAt")>System.currentTimeMillis();}
    private void display(JSONObject r)throws Exception{
        JSONObject p=r.getJSONObject("progress");
        int done=p.getInt("reported"),w=p.getInt("wins"),l=p.getInt("losses"),d=p.getInt("draws");
        if(p.getInt("requested")!=requested||done<0||done>requested||w<0||l<0||d<0||w+l+d!=done||
            !(builtin?"deterministic_practice_receipt":"owner_reported").equals(p.getString("evidence")))throw new SecurityException("Invalid progress");
        reported=done;loaded=true;ended=!active(r);
        status.setText(app+" — "+mode.replace('_',' ')+"\n"+done+" / "+requested+" matches reported\nWins "+w+" | Losses "+l+" | Draws "+d+
            "\nStatus: "+r.optString("status")+(builtin?"\nAthena practice engine. Actual rule-based moves in this companion only.":"\nOwner-played results only. Return here after each completed match."));
    }
    private void practice(){
        if(!playing||!resumed||ended||busy||!loaded){playing=false;buttons();return;}
        final PracticeMatch match=PracticeMatch.play(id,reported+1);
        status.setText("Athena Practice match "+(reported+1)+"/"+requested+" — "+match.initial+" tokens");
        buttons();
        showMove(match,0);
    }
    private void showMove(PracticeMatch match,int n){
        if(!playing||!resumed||ended){playing=false;buttons();return;}
        if(n==match.moves.size()){operation("match",match.result);return;}
        status.append("\n"+match.moves.get(n));
        main.postDelayed(()->showMove(match,n+1),250);
    }
    private void operation(String action,String result){
        if(busy||ended||!resumed||id==null)return;
        busy=true;buttons();
        final int expected=reported;
        worker.execute(()->{
            JSONObject row=null;String error=null,key=null;boolean launch=false;
            try{
                key=new DeviceVault(this).load();
                if(!LaunchPolicy.token(key)||!target.equals(LaunchPolicy.id(key)))throw new SecurityException("Device changed");
                row=find(key);
                if(active(row)){
                    if("open".equals(action)){
                        launch=pkg.equals(AppLauncher.resolve(this,app));
                        if(!launch)throw new SecurityException("Installed app changed");
                    }else if("match".equals(action)){
                        if(row.getJSONObject("progress").getInt("reported")!=expected)throw new SecurityException("Progress changed; refresh first");
                        row=AthenaApi.call(key,"android/tasks",AthenaApi.obj("action","record_match","id",id,"claim",claim,"sequence",expected+1,"result",result)).getJSONObject("task");
                    }else if("stop".equals(action)){
                        row=AthenaApi.call(key,"android/tasks",AthenaApi.obj("action","finish","id",id,"claim",claim,"outcome",AthenaApi.obj("status","tracking_stopped"))).getJSONObject("task");
                    }
                }
            }catch(Exception e){error="Session request not confirmed. Refresh before reporting again.";}
            final JSONObject r=row;final String err=error,authorizedKey=key;final boolean start=launch;
            main.post(()->{
                busy=false;if(isDestroyed())return;
                try{
                    if(err!=null){playing=false;autoStart=false;loaded=false;status.setText(err);}
                    else if(r!=null&&id.equals(r.optString("id"))&&target.equals(r.optString("target"))){
                        display(r);
                        if(ended){playing=false;autoStart=false;}
                        if(start&&resumed&&hasWindowFocus()&&!ended&&authorizedKey.equals(new DeviceVault(this).load())&&pkg.equals(AppLauncher.resolve(this,app))){
                            if(!AppLauncher.launch(this,pkg))status.append("\nLaunch not confirmed.");
                        }
                    }
                }catch(Exception e){playing=false;loaded=false;status.setText("Invalid or unconfirmed session state. Refresh.");}
                if(autoStart&&resumed&&loaded&&!ended&&"refresh".equals(action)){autoStart=false;playing=true;main.postDelayed(()->practice(),400);}
                buttons();
                if(builtin&&playing&&resumed&&!ended&&loaded&&"match".equals(action))main.postDelayed(()->practice(),600);
            });
        });
    }
    @Override protected void onDestroy(){playing=false;main.removeCallbacksAndMessages(null);worker.shutdown();super.onDestroy();}
}
