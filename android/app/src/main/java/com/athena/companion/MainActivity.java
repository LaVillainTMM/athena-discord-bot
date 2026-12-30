package com.athena.companion;

import android.app.*;
import android.os.*;
import android.content.*;
import android.content.pm.*;
import android.graphics.Color;
import android.media.MediaPlayer;
import android.speech.RecognizerIntent;
import android.util.Base64;
import android.view.View;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;

public final class MainActivity extends Activity {
    private final Handler handler=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final ExecutorService polling=Executors.newSingleThreadExecutor();
    private boolean pollBusy;
    private String historyCursor=null,dmCursor=null;
    private String pendingText=null,pendingRequestId=null;
    private DeviceVault vault;
    private String token,lastReply="";
    private boolean visible,verified,busy,reviewing,vaultUnavailable;
    private boolean askedAlerts;
    private int generation=0;
    private TextView status,log,tasks;
    private EditText input,label;
    private LinearLayout taskButtons,root;
    private MediaPlayer player;
    private File audioFile;
    private final Runnable tick=new Runnable(){ public void run(){
        if(visible&&!busy&&!reviewing&&token!=null){
            if(verified) refresh(false); else verify();
        }
        if(visible) handler.postDelayed(this,15000);
    }};
    private interface Result {void accept(JSONObject o) throws Exception;}
    private interface Job {JSONObject run() throws Exception;}
    private void run(Job job,Result result){run(job,result,false);}
    private void run(Job job,Result result,boolean identityCheck){
        if(!visible||busy) return;
        busy=true; int version=generation;
        worker.execute(()->{
            JSONObject value=null; Exception failure=null;
            try{value=job.run();}catch(Exception e){failure=e;}
            final JSONObject v=value; final Exception err=failure;
            handler.post(()->{
                busy=false;
                if(!visible||version!=generation||isFinishing()||isDestroyed()) return;
                if(err!=null){
                    if(err.getMessage()!=null&&err.getMessage().matches("Athena HTTP [0-9]{3}"))
                        status.setText(err.getMessage()+". Request not completed; your message draft is retained.");
                    else status.setText("Request failed ("+err.getClass().getSimpleName()+").");
                    if("Athena HTTP 401".equals(err.getMessage())||(identityCheck&&(err instanceof SecurityException||"Athena HTTP 403".equals(err.getMessage())))){
                        verified=false;clearTasks();
                    }
                    return;
                }
                try{result.accept(v);}catch(Exception e){status.setText("Response could not be used safely.");}
            });
        });
    }
    @Override public void onCreate(Bundle b){
        super.onCreate(b);
        getWindow().setFlags(8192,8192);
        vault=new DeviceVault(this);
        root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setPadding(20,20,20,20);
        root.setBackgroundColor(Color.rgb(16,24,39));
        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.addView(root);setContentView(scroll);
        // Use system insets for edge-to-edge devices (Android 15+).
        root.setOnApplyWindowInsetsListener((v,insets)->{
            v.setPadding(20+insets.getSystemWindowInsetLeft(),20+insets.getSystemWindowInsetTop(),
                20+insets.getSystemWindowInsetRight(),20+insets.getSystemWindowInsetBottom());return insets;
        });
        TextView heading=txt("ATHENA",26);heading.setTextColor(Color.rgb(143,203,255));
        status=txt("Not paired",14);
        label=new EditText(this);label.setSingleLine(true);label.setHint("Device name");label.setText("Athena-Phone");label.setTextColor(Color.WHITE);label.setHintTextColor(Color.LTGRAY);root.addView(label);
        button("Copy pairing request",()->pair());
        button("Verify pairing",()->verify());
        button("Forget local pairing",()->forget());
        txt("Conversation",20);
        log=txt("Enter a message or use the microphone to dictate.",15); log.setTextIsSelectable(true);
        input=new EditText(this);input.setHint("Message Athena");input.setTextColor(Color.WHITE);input.setHintTextColor(Color.LTGRAY);input.setMaxLines(4);input.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(4000)});root.addView(input);
        button("Send",()->send());button("Dictate",()->dictate());button("Speak last reply",()->speak());
        button("Private account history",()->history(false));button("Older account history",()->history(true));
        button("Discord private DM history",()->discordHistory(false));button("Older Discord DMs",()->discordHistory(true));
        txt("Device requests",20);tasks=txt("Verify this phone to receive requests.",14);
        button("Refresh requests",()->refresh(true));
        button("Enable background request alerts",()->enableAlerts());
        button("Stop background request alerts",()->{RequestAlerts.stop(this);status.setText("Background request monitoring disabled.");});
        button("Show installed app names",()->listApps());
        taskButtons=new LinearLayout(this);taskButtons.setOrientation(LinearLayout.VERTICAL);root.addView(taskButtons);
        try{token=vault.load();if(token!=null)status.setText("Saved pairing found. Verifying…");}
        catch(Exception e){vaultUnavailable=true;status.setText("Saved pairing unavailable. Revoke the old device before forgetting it.");}
    }
    private TextView txt(String value,int size){TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(Color.WHITE);t.setPadding(0,8,0,8);root.addView(t);return t;}
    private void button(String title,Runnable action){Button b=new Button(this);b.setText(title);b.setAllCaps(false);b.setOnClickListener(v->action.run());root.addView(b);}
    @Override protected void onResume(){super.onResume();visible=true;handler.removeCallbacks(tick);handler.post(tick);}
    @Override protected void onPause(){visible=false;verified=false;generation++;reviewing=false;handler.removeCallbacks(tick);stopAudio();super.onPause();}
    @Override protected void onDestroy(){handler.removeCallbacks(tick);worker.shutdown();polling.shutdown();stopAudio();super.onDestroy();}
    private void append(String s){
        String all=log.getText().toString()+"\n\n"+s;
        log.setText(all.substring(Math.max(0,all.length()-18000)));
    }
    private void clearTasks(){taskButtons.removeAllViews();tasks.setText("Verify this device; no tasks authorized.");}
    private boolean ready(){if(!visible||busy||!verified){status.setText("Wait for device verification or the active request.");return false;}return true;}
    private void pair(){
        if(!visible||busy) return;
        if(vaultUnavailable){status.setText("Revoke the old pairing, then Forget local pairing first.");return;}
        try{
            String name=label.getText().toString().trim();
            if(!name.matches("[A-Za-z0-9 _.-]{1,48}")) throw new IllegalArgumentException();
            if(token==null){String fresh=LaunchPolicy.newToken();vault.save(fresh);token=fresh;}
            String command=LaunchPolicy.pairing(token,name);
            ((android.content.ClipboardManager)getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("Athena pairing request",command));
            status.setText("Pairing request copied. Paste it in your existing private Athena Discord DM, then Verify pairing here. Never share your raw device credential.");
        }catch(Exception e){status.setText("Cannot generate pairing. Check device name and Android Keystore.");}
    }
    private void forget(){
        if(!visible||busy) return;
        String id=token==null?"the old device":LaunchPolicy.id(token);
        new AlertDialog.Builder(this).setTitle("Forget local pairing?").setMessage("First revoke the enrollment in your private Athena Discord DM: Athena revoke android "+id+". Forgetting locally does not revoke the server record.").setNegativeButton("Cancel",null).setPositiveButton("Forget locally",(d,w)->{
            try{RequestAlerts.stop(this);vault.forget();vaultUnavailable=false;token=null;verified=false;historyCursor=null;dmCursor=null;pendingText=null;pendingRequestId=null;generation++;clearTasks();status.setText("Local pairing removed.");}catch(Exception e){status.setText("Could not clear pairing.");}
        }).show();
    }
    private void verify(){
        if(token==null){status.setText("Copy a pairing request first.");return;}
        if(busy)return;
        final String key=token;
        run(()->AthenaApi.verify(key),o->{verified=true;status.setText("Authenticated Android device. Owner "+o.getString("discordId").substring(0,4)+"…");
            if(RequestAlerts.enabled(this)){
                try{RequestAlerts.start(this);}catch(RuntimeException e){status.setText("Authenticated. Background alerts unavailable; enable them again.");}
            }else if(!askedAlerts){
                askedAlerts=true;enableAlerts();
            }
            refresh(false);},true);
    }
    private void enableAlerts(){
        if(!ready())return;
        new AlertDialog.Builder(this).setTitle("Enable background request alerts?")
          .setMessage("Athena checks your authenticated device queue every 30 seconds while monitoring is active. An ongoing notification lets you stop it. Approve or deny each task from its notification. No automatic launches or device-wide permissions. Internet and battery use apply.")
          .setNegativeButton("Not now",null).setPositiveButton("Enable",(d,w)->{
              if(android.os.Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
                  requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},42);
              }else startAlerts();
          }).show();
    }
    @Override public void onRequestPermissionsResult(int requestCode,String[] permissions,int[] results){
        super.onRequestPermissionsResult(requestCode,permissions,results);
        if(requestCode==42){
            if(results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED)startAlerts();
            else status.setText("Notifications not allowed. In-app approval remains available.");
        }
    }
    private void startAlerts(){
        if(token==null||!RequestAlerts.allowed(this)){
            status.setText("Allow Athena notifications including its approval channel first.");return;
        }
        try{
            RequestAlerts.enabled(this,true);RequestAlerts.start(this);
            status.setText("Background request alerts enabled.");
        }catch(RuntimeException e){RequestAlerts.enabled(this,false);status.setText("Background monitoring could not start.");}
    }
    private Map<String,String> apps(){return AppLauncher.apps(this);}
    private void listApps(){
        if(!ready())return;
        TreeMap<String,String> sorted=new TreeMap<>(apps());
        StringBuilder names=new StringBuilder();
        for(Map.Entry<String,String> e:sorted.entrySet()){
            if(!e.getKey().equals(getPackageName())) names.append(e.getValue()).append(" | ").append(e.getKey()).append("\n");
        }
        new AlertDialog.Builder(this).setTitle("Installed launchable apps").setMessage(names.length()==0?"None visible":names.toString()).setPositiveButton("Close",null).show();
    }
    private String resolve(String name){return AppLauncher.resolve(this,name);}
    private boolean launch(String pkg){return visible&&AppLauncher.launch(this,pkg);}
    private void send(){
        if(!ready())return;
        String text=input.getText().toString().trim();if(text.isEmpty())return;
        stopAudio();String name=LaunchPolicy.remoteLaunch(text)?null:LaunchPolicy.directLaunch(text);
        if(name!=null){
            String pkg=resolve(name);
            if(pkg==null){append("Athena: No unique installed launchable app. Use exact displayed name or package.");return;}
            String key=token;
            new AlertDialog.Builder(this).setTitle("Approve launch").setMessage(name+"\n"+pkg+"\nOpen this exact installed app?").setNegativeButton("Cancel",null).setPositiveButton("Open",(d,w)->{
                if(!ready())return;
                run(()->AthenaApi.verify(key),o->{
                    if(!pkg.equals(resolve(name))){append("Athena: App match changed.");return;}
                    input.setText("");append("Athena: "+(launch(pkg)?"Launch requested.":"Launch unavailable."));
                });
            }).show();return;
        }
        final String key=token;
        if(!text.equals(pendingText)){pendingText=text;pendingRequestId=UUID.randomUUID().toString();}
        final String requestId=pendingRequestId;
        status.setText("Sending message to Athena…");
        run(()->AthenaApi.call(key,"chat",AthenaApi.obj("text",text,"fullSystem",false,"requestId",requestId)),o->{
            lastReply=o.getString("reply");
            append("You: "+text+"\nAthena: "+lastReply);
            if(!"unavailable".equals(o.optString("replyStatus"))&&text.equals(input.getText().toString().trim())){input.setText("");pendingText=null;pendingRequestId=null;}
            status.setText("unavailable".equals(o.optString("replyStatus"))?"Reply unavailable; draft retained.":o.optBoolean("historySaved",true)?"Reply received.":"Reply received; account history storage failed.");
        });
    }
    private void history(boolean older){
        if(!ready())return;
        if(older&&historyCursor==null){status.setText("No older page is available.");return;}
        final String cursor=older?historyCursor:null,key=token;
        run(()->AthenaApi.call(key,"device-history",AthenaApi.obj("cursor",cursor==null?JSONObject.NULL:cursor,"consent",true)),o->{
            JSONArray rows=o.getJSONArray("messages");
            if(rows.length()==0)append("No matching private conversation pairs in this page; older records may exist.");
            for(int i=0;i<Math.min(rows.length(),25);i++){
                JSONObject row=rows.getJSONObject(i);
                append(row.optString("at")+" | "+row.optString("platform")+"\nYou: "+row.optString("text")+"\nAthena: "+row.optString("reply"));
            }
            historyCursor=o.isNull("nextCursor")?null:o.optString("nextCursor",null);
            status.setText(historyCursor==null?"End of available account history.":"Older page available.");
        });
    }
    private void discordHistory(boolean older){
        if(!ready())return;
        if(older&&dmCursor==null){status.setText("No older Discord page available.");return;}
        final String cursor=older?dmCursor:null,key=token;
        run(()->AthenaApi.call(key,"device-discord-dm-history",AthenaApi.obj("cursor",cursor==null?JSONObject.NULL:cursor,"consent",true)),o->{
            JSONArray rows=o.getJSONArray("messages");
            for(int i=0;i<Math.min(rows.length(),25);i++){
                JSONObject row=rows.getJSONObject(i);
                append(row.optString("at")+" | Discord "+row.optString("speaker")+"\n"+row.optString("text"));
            }
            if(rows.length()==0)append("No displayable messages in this private Discord page.");
            dmCursor=o.isNull("nextCursor")?null:o.optString("nextCursor",null);
            status.setText(dmCursor==null?"End of available Discord DMs.":"Older Discord messages available.");
        });
    }
    private void dictate(){
        if(!visible||busy)return;
        new AlertDialog.Builder(this).setTitle("Dictate a message").setMessage("Android's selected speech recognizer may process your audio. Review the transcription before sending it to Athena.").setNegativeButton("Cancel",null).setPositiveButton("Dictate",(d,w)->{
            try{
                Intent i=new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS,1);startActivityForResult(i,21);
            }catch(Exception e){status.setText("Android speech recognizer unavailable.");}
        }).show();
    }
    @Override protected void onActivityResult(int r,int c,Intent data){super.onActivityResult(r,c,data);
        if(r==21&&c==RESULT_OK&&data!=null){
            ArrayList<String> matches=data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if(matches!=null&&!matches.isEmpty()){input.setText(matches.get(0));status.setText("Review the dictated message, then Send.");}
        }
    }
    private void speak(){
        if(!ready()||lastReply.isEmpty())return;
        final String key=token,reply=lastReply.substring(0,Math.min(600,lastReply.length()));
        stopAudio();
        run(()->AthenaApi.call(key,"speech",AthenaApi.obj("text",reply)),o->{
            status.setText("Speaking using "+o.optString("voice","configured voice"));
            byte[] bytes=Base64.decode(o.getString("audio"),Base64.DEFAULT);
            if(bytes.length<100||bytes.length>1000000)throw new IOException("Invalid speech");
            audioFile=File.createTempFile("athena-voice-",".mp3",getCacheDir());
            try(FileOutputStream out=new FileOutputStream(audioFile)){out.write(bytes);}
            player=new MediaPlayer();player.setDataSource(audioFile.getAbsolutePath());
            player.setOnCompletionListener(p->stopAudio());player.setOnErrorListener((p,a,b)->{stopAudio();return true;});
            player.setOnPreparedListener(p->{if(visible&&player==p)p.start();else stopAudio();});player.prepareAsync();
        });
    }
    private void stopAudio(){
        if(player!=null){player.release();player=null;}
        if(audioFile!=null){audioFile.delete();audioFile=null;}
    }
    private boolean validTask(JSONObject row,String own){
        return "queued".equals(row.optString("status"))&&RequestAlerts.ticket(this,row).queued(own,System.currentTimeMillis());
    }
    private void refresh(boolean manual){
        if(!visible||pollBusy||reviewing||!verified||token==null){
            if(manual)status.setText("Verify this phone and finish any active request.");
            return;
        }
        String key=token,own=LaunchPolicy.id(key);
        final int version=generation;
        pollBusy=true;
        polling.execute(()->{
            JSONObject result=null;
            try{result=AthenaApi.call(key,"android/tasks",AthenaApi.obj("action","list"));}catch(Exception ignored){}
            final JSONObject o=result;
            handler.post(()->{
            pollBusy=false;
            if(!visible||version!=generation||isDestroyed()||reviewing)return;
            if(o==null){tasks.setText("Task queue unavailable; chat and pairing are unchanged.");return;}
            try{
            taskButtons.removeAllViews();JSONArray rows=o.getJSONArray("tasks");int count=0;
            for(int i=0;i<Math.min(rows.length(),32);i++){
                JSONObject row=rows.getJSONObject(i);
                if(!validTask(row,own))continue;
                Button b=new Button(this);b.setAllCaps(false);b.setText(row.getString("kind").equals("mobile_game_tracking")?"Track matches: "+row.getString("app"):row.getString("kind").equals("application_launch")?"Open "+row.getString("app"):"Check "+row.getString("app"));
                b.setOnClickListener(v->review(row));taskButtons.addView(b);count++;
            }
            tasks.setText(count==0?"No queued requests.":count+" request(s) need local approval.");
            }catch(Exception ex){tasks.setText("Task response invalid.");}
            });
        });
    }
    private void review(JSONObject row){
        if(!ready()||reviewing||!validTask(row,LaunchPolicy.id(token)))return;
        String key=token,id=row.optString("id"),kind=row.optString("kind"),app=row.optString("app"),pkg=RequestAlerts.ticket(this,row).pkg;
        TaskTicket ticket=RequestAlerts.ticket(this,row);
        reviewing=true;
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Approve device request")
            .setMessage(app+"\n"+(pkg==null?"No unique installed app.":pkg)+"\n"+kind+(ticket.game()?"\n"+ticket.matches+" "+ticket.mode.replace('_',' ')+(ticket.builtin()?" built-in practice matches.":" owner-played matches; no autoplay."):"")+"\nOnly this requested operation is authorized.")
            .setNeutralButton("Later",null).setNegativeButton("Decline",(d,w)->{
                run(()->AthenaApi.call(key,"android/tasks",AthenaApi.obj("action","decline","id",id,"consent",true)),o->{status.setText("Task declined.");refresh(false);});
            }).setPositiveButton("Approve",(d,w)->claim(row,key,pkg)).create();
        dialog.setOnDismissListener(d->reviewing=false);dialog.show();
    }
    private void claim(JSONObject row,String key,String pkg){
        if(!ready()||!validTask(row,LaunchPolicy.id(key)))return;
        if(pkg==null){status.setText("No exact installed launcher. Open Show installed app names and request the exact label or package.");return;}
        TaskTicket t=RequestAlerts.ticket(this,row);
        if(!t.exactPackage(pkg)){status.setText("App resolution changed; refresh request.");return;}
        startActivity(RequestAlerts.intent(this,t,true));
    }
}
