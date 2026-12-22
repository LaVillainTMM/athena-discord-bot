package com.athena.companion;

import android.app.Activity;
import android.content.*;
import android.content.pm.*;
import java.util.*;

final class AppLauncher {
    private AppLauncher(){}
    static Map<String,String> apps(Context context){
        Map<String,String> result=new LinkedHashMap<>();
        Intent query=new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        for(ResolveInfo info:context.getPackageManager().queryIntentActivities(query,0)){
            if(info.activityInfo!=null&&info.activityInfo.exported&&info.activityInfo.enabled)
                result.put(info.activityInfo.packageName,info.loadLabel(context.getPackageManager()).toString());
        }
        return result;
    }
    static String resolve(Context context,String name){
        return LaunchPolicy.unique(name,apps(context),context.getPackageName());
    }
    static boolean launch(Activity activity,String pkg){
        if(pkg==null||pkg.equals(activity.getPackageName())||!activity.hasWindowFocus())return false;
        PackageManager pm=activity.getPackageManager();
        Intent launch=pm.getLaunchIntentForPackage(pkg);
        if(launch==null||launch.getComponent()==null){
            Intent query=new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(pkg);
            Set<ComponentName> candidates=new HashSet<>();
            for(ResolveInfo r:pm.queryIntentActivities(query,0)){
                ActivityInfo a=r.activityInfo;
                if(a!=null&&a.exported&&a.enabled&&pkg.equals(a.packageName))candidates.add(new ComponentName(pkg,a.name));
            }
            if(candidates.size()!=1)return false;
            launch=query.setComponent(candidates.iterator().next());
        }
        if(!pkg.equals(launch.getComponent().getPackageName()))return false;
        try{activity.startActivity(launch);return true;}catch(RuntimeException e){return false;}
    }
}
