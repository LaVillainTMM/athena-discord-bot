package com.athena.companion;

import android.app.*;
import android.content.*;
import android.os.*;
import org.json.*;
import java.util.*;
import java.util.concurrent.*;

/** User-started, visible foreground monitor; receives tasks, never runs them. */
public final class RequestMonitor extends Service {
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final Set<String> posted=new HashSet<>();
    private boolean running,busy;
    private final Runnable poll=()->poll();
    @Override public IBinder onBind(Intent i){return null;}
    @Override public int onStartCommand(Intent i,int flags,int startId){
        if(i!=null&&RequestAlerts.STOP.equals(i.getAction())){
            RequestAlerts.enabled(this,false);stopSelf();return START_NOT_STICKY;
        }
        RequestAlerts.channels(this);
        startForeground(RequestAlerts.SERVICE_ID,RequestAlerts.monitor(this,"Checking approved-device queue"));
        if(!RequestAlerts.enabled(this)||!RequestAlerts.allowed(this)){stopSelf();return START_NOT_STICKY;}
        if(!running){
            running=true;
            for(android.service.notification.StatusBarNotification n:RequestAlerts.manager(this).getActiveNotifications())
                if(n.getTag()!=null&&n.getTag().startsWith("request:"))posted.add(n.getTag().substring(8));
            main.post(poll);
        }
        return START_STICKY;
    }
    private void poll(){
        if(!running||busy)return;
        if(!RequestAlerts.enabled(this)||!RequestAlerts.allowed(this)){stopSelf();return;}
        busy=true;
        worker.execute(()->{
            String token=null;JSONArray rows=null;Exception error=null;
            try{
                token=new DeviceVault(this).load();
                if(token==null)throw new SecurityException("No enrolled device");
                rows=AthenaApi.call(token,"android/tasks",AthenaApi.obj("action","list")).getJSONArray("tasks");
            }catch(Exception e){
                error=e;
                // A task-service 403 does not by itself revoke device enrollment.
                if(token!=null&&"Athena HTTP 403".equals(e.getMessage())){
                    try{AthenaApi.verify(token);error=new java.io.IOException("Task service unavailable");}
                    catch(SecurityException rejected){error=rejected;}
                    catch(Exception verifyFailure){
                        if("Athena HTTP 403".equals(verifyFailure.getMessage())||"Athena HTTP 401".equals(verifyFailure.getMessage()))error=verifyFailure;
                        else error=new java.io.IOException("Task and identity service unavailable");
                    }
                }
            }
            final JSONArray result=rows;final String key=token;final Exception failure=error;
            main.post(()->{
                busy=false;if(!running)return;
                if(failure!=null){
                    String message=failure.getMessage();
                    if(failure instanceof SecurityException||"Athena HTTP 401".equals(message)||"Athena HTTP 403".equals(message)){
                        RequestAlerts.enabled(this,false);stopSelf();return;
                    }
                    RequestAlerts.manager(this).notify(RequestAlerts.SERVICE_ID,RequestAlerts.monitor(this,"Connection unavailable; retrying"));
                    main.postDelayed(poll,60000);return;
                }
                try{
                    Set<String> next=new HashSet<>();String own=LaunchPolicy.id(key);
                    for(int n=0;n<Math.min(32,result.length());n++){
                        JSONObject row=result.getJSONObject(n);
                        if(!"queued".equals(row.optString("status")))continue;
                        TaskTicket t=RequestAlerts.ticket(this,row);
                        if(t.queued(own,System.currentTimeMillis())){
                            next.add(t.id);
                            if(!posted.contains(t.id))RequestAlerts.post(this,t);
                        }
                    }
                    for(String old:posted)if(!next.contains(old))RequestAlerts.cancel(this,old);
                    posted.clear();posted.addAll(next);
                    RequestAlerts.manager(this).notify(RequestAlerts.SERVICE_ID,RequestAlerts.monitor(this,"Waiting for authenticated requests"));
                }catch(Exception e){
                    RequestAlerts.manager(this).notify(RequestAlerts.SERVICE_ID,RequestAlerts.monitor(this,"Request response unavailable"));
                }
                main.postDelayed(poll,30000);
            });
        });
    }
    @Override public void onDestroy(){
        running=false;main.removeCallbacksAndMessages(null);worker.shutdownNow();
        for(String id:posted)RequestAlerts.cancel(this,id);
        posted.clear();stopForeground(STOP_FOREGROUND_REMOVE);super.onDestroy();
    }
}
