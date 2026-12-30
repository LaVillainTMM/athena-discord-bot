package com.athena.companion;

import java.util.Objects;

/** Immutable snapshot of the task displayed for explicit approval. */
public final class TaskTicket {
    public final String id,target,kind,app,pkg;
    public final long expires;
    public final int matches;
    public final String mode,engine;
    public TaskTicket(String id,String target,String kind,String app,String pkg,long expires){
        this(id,target,kind,app,pkg,expires,0,"");
    }
    public TaskTicket(String id,String target,String kind,String app,String pkg,long expires,int matches,String mode){
        this(id,target,kind,app,pkg,expires,matches,mode,"");
    }
    public TaskTicket(String id,String target,String kind,String app,String pkg,long expires,int matches,String mode,String engine){
        this.id=id;this.target=target;this.kind=kind;this.app=app;this.pkg=pkg;this.expires=expires;this.matches=matches;this.mode=mode;this.engine=engine==null?"":engine;
    }
    public boolean game(){return "mobile_game_tracking".equals(kind);}
    public boolean builtin(){return game()&&"Athena Practice".equals(app)&&"practice".equals(mode)&&"builtin_practice".equals(engine);}
    public boolean planValid(){
        return !game()||((engine.isEmpty()&&!"Athena Practice".equals(app)||builtin())&&matches>=1&&matches<=20&&java.util.Arrays.asList("ranked","pride_ranked","practice","local","casual").contains(mode));
    }
    public boolean planMatches(int count,String mode){return planMatches(count,mode,"");}
    public boolean planMatches(int count,String mode,String engine){
        return !game()||(planValid()&&matches==count&&Objects.equals(this.mode,mode)&&Objects.equals(this.engine,engine));
    }
    public boolean queued(String own,long now){
        return planValid()&&LaunchPolicy.inbound(id,target,own,kind,app,"queued",expires,now);
    }
    public boolean matches(String id,String target,String kind,String app,long expiry){
        return Objects.equals(this.id,id)&&Objects.equals(this.target,target)&&
          Objects.equals(this.kind,kind)&&Objects.equals(this.app,app)&&expires==expiry;
    }
    public boolean exactPackage(String candidate){
        return pkg!=null&&pkg.equals(candidate);
    }
}
