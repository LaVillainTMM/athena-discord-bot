package com.athena.companion;

import java.util.Objects;

/** Immutable snapshot of the task displayed for explicit approval. */
public final class TaskTicket {
    public final String id,target,kind,app,pkg;
    public final long expires;
    public TaskTicket(String id,String target,String kind,String app,String pkg,long expires){
        this.id=id;this.target=target;this.kind=kind;this.app=app;this.pkg=pkg;this.expires=expires;
    }
    public boolean queued(String own,long now){
        return LaunchPolicy.inbound(id,target,own,kind,app,"queued",expires,now);
    }
    public boolean matches(String id,String target,String kind,String app,long expiry){
        return Objects.equals(this.id,id)&&Objects.equals(this.target,target)&&
          Objects.equals(this.kind,kind)&&Objects.equals(this.app,app)&&expires==expiry;
    }
    public boolean exactPackage(String candidate){
        return pkg!=null&&pkg.equals(candidate);
    }
}
