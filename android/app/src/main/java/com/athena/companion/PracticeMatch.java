package com.athena.companion;
import java.util.*;
/** Original local take-token game. No external app or copyrighted game assets. */
public final class PracticeMatch {
    public final int initial;
    public final List<String> moves;
    public final String result;
    private PracticeMatch(int initial,List<String> moves,String result){this.initial=initial;this.moves=Collections.unmodifiableList(moves);this.result=result;}
    public static PracticeMatch play(String id,int sequence){
        if(id==null||!id.matches("[a-f0-9]{24}")||sequence<1||sequence>20)throw new IllegalArgumentException();
        int seed=Integer.parseInt(id.substring(0,4),16)+sequence*7;
        int initial=12+seed%11,remaining=initial,turn=0;boolean athena=sequence%2==1;
        List<String> moves=new ArrayList<>();
        while(remaining>0){
            int best=remaining%4;
            int count=Math.min(remaining,athena?(best==0?1:best):1+(seed+turn*3+remaining)%3);
            remaining-=count;
            moves.add((athena?"Athena":"Practice opponent")+" took "+count+"; "+remaining+" tokens left.");
            if(remaining==0)return new PracticeMatch(initial,moves,athena?"win":"loss");
            athena=!athena;turn++;
        }
        throw new IllegalStateException();
    }
}
