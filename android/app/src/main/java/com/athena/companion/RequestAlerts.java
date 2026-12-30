package com.athena.companion;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import org.json.*;

final class RequestAlerts {
    static final String MONITOR="athena_monitor_v1",REQUEST="athena_requests_v1",RESULT="athena_results_v1";
    static final String STOP="com.athena.companion.STOP_REQUEST_MONITOR";
    static final int SERVICE_ID=4101;
    private RequestAlerts(){}
    static NotificationManager manager(Context c){return c.getSystemService(NotificationManager.class);}
    static void channels(Context c){
        NotificationManager m=manager(c);
        m.createNotificationChannel(new NotificationChannel(MONITOR,"Athena request monitoring",NotificationManager.IMPORTANCE_LOW));
        m.createNotificationChannel(new NotificationChannel(REQUEST,"Athena approval requests",NotificationManager.IMPORTANCE_HIGH));
        m.createNotificationChannel(new NotificationChannel(RESULT,"Athena request results",NotificationManager.IMPORTANCE_DEFAULT));
    }
    static boolean allowed(Context c){
        channels(c);
        NotificationManager m=manager(c);
        return (Build.VERSION.SDK_INT<33||c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED)
          &&m.areNotificationsEnabled()&&m.getNotificationChannel(REQUEST).getImportance()!=NotificationManager.IMPORTANCE_NONE
          &&m.getNotificationChannel(MONITOR).getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    static boolean enabled(Context c){return c.getSharedPreferences("athena_alerts",0).getBoolean("enabled",false);}
    static void enabled(Context c,boolean value){
        c.getSharedPreferences("athena_alerts",0).edit().putBoolean("enabled",value).apply();
    }
    static void start(Context c){if(enabled(c)&&allowed(c))c.startForegroundService(new Intent(c,RequestMonitor.class));}
    static void stop(Context c){enabled(c,false);c.stopService(new Intent(c,RequestMonitor.class));}
    static PendingIntent main(Context c){
        return PendingIntent.getActivity(c,1,new Intent(c,MainActivity.class),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }
    static Notification monitor(Context c,String detail){
        PendingIntent stop=PendingIntent.getService(c,2,new Intent(c,RequestMonitor.class).setAction(STOP),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(c,MONITOR).setSmallIcon(android.R.drawable.ic_dialog_info)
          .setContentTitle("Athena is monitoring device requests").setContentText(detail)
          .setOngoing(true).setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(main(c))
          .addAction(new Notification.Action.Builder(null,"Stop monitoring",stop).build()).build();
    }
    static TaskTicket ticket(Context c,JSONObject row){
        String app=row.optString("app");JSONObject plan=row.optJSONObject("game");
        String engine=plan==null?"":plan.optString("engine","");
        String pkg="builtin_practice".equals(engine)&&"Athena Practice".equals(app)?c.getPackageName():AppLauncher.resolve(c,app);
        return new TaskTicket(row.optString("id"),row.optString("target"),row.optString("kind"),app,
          pkg,row.optLong("expiresAt"),plan==null?0:plan.optInt("matches"),plan==null?"":plan.optString("mode"),engine);
    }
    static Intent intent(Context c,TaskTicket t,boolean approve){
        return new Intent(c,TaskApprovalActivity.class)
          .setData(Uri.parse("athena://request/"+t.id+"/"+(approve?"approve":"deny")))
          .putExtra("id",t.id).putExtra("target",t.target).putExtra("kind",t.kind)
          .putExtra("app",t.app).putExtra("pkg",t.pkg).putExtra("expires",t.expires)
          .putExtra("matches",t.matches).putExtra("mode",t.mode).putExtra("engine",t.engine).putExtra("approve",approve);
    }
    static PendingIntent action(Context c,TaskTicket t,boolean approve){
        return PendingIntent.getActivity(c,0,intent(c,t,approve),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }
    static Notification.Action decision(Context c,TaskTicket t,boolean approve){
        Notification.Action.Builder b=new Notification.Action.Builder(null,approve?"Approve":"Deny",action(c,t,approve));
        if(Build.VERSION.SDK_INT>=31)b.setAuthenticationRequired(true);
        return b.build();
    }
    static void post(Context c,TaskTicket t){
        if(!allowed(c))return;
        long remaining=t.expires-System.currentTimeMillis();
        if(remaining<=0)return;
        String text=t.app+" | "+(t.pkg==null?"No unique installed launcher":t.pkg)+(t.game()?" | "+t.matches+" "+t.mode.replace('_',' ')+(t.builtin()?" built-in practice matches.":" owner-played matches. No autoplay."):"");
        Notification.Builder b=new Notification.Builder(c,REQUEST)
          .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("Athena: "+(t.game()?"track game session?":"application_launch".equals(t.kind)?"open app?":"check app?"))
          .setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text+"\nExpires in up to 10 minutes for app launches."))
          .setVisibility(Notification.VISIBILITY_PRIVATE).setOnlyAlertOnce(true).setTimeoutAfter(remaining)
          .setContentIntent(main(c)).setAutoCancel(false);
        if(t.pkg!=null)b.addAction(decision(c,t,true));
        b.addAction(decision(c,t,false));
        manager(c).notify("request:"+t.id,0,b.build());
    }
    static void cancel(Context c,String id){manager(c).cancel("request:"+id,0);}
    static void result(Context c,String id,String message){
        cancel(c,id);
        if(!allowed(c))return;
        manager(c).notify("result:"+id,0,new Notification.Builder(c,RESULT)
          .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("Athena device request")
          .setContentText(message).setStyle(new Notification.BigTextStyle().bigText(message))
          .setVisibility(Notification.VISIBILITY_PRIVATE).setTimeoutAfter(300000).setAutoCancel(true).build());
    }
}
