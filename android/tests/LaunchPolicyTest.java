import com.athena.companion.LaunchPolicy;
import java.util.*;
import com.athena.companion.TaskTicket;
import com.athena.companion.PracticeMatch;
public class LaunchPolicyTest {
    static void check(boolean b){if(!b)throw new AssertionError();}
    public static void main(String[] args)throws Exception{
        String token=LaunchPolicy.newToken(),id=LaunchPolicy.id(token);
        check(LaunchPolicy.token(token));check(!LaunchPolicy.newToken().equals(token));
        String pair=LaunchPolicy.pairing(token,"Athena-Phone");
        check(pair.startsWith("Athena pair android "+id+" "));check(!pair.contains(token));
        check("Dragon Ball Legends".equals(LaunchPolicy.directLaunch("Athena, open Dragon Ball Legends")));
        check("".equals(LaunchPolicy.directLaunch("open https://example.com")));
        check(LaunchPolicy.remoteLaunch("Athena, start Dragon Ball Legends on my phone"));
        check(!LaunchPolicy.remoteLaunch("open OneNote"));
        check(LaunchPolicy.directLaunch("Open the Yazar app on my phone, read the entire draft for my book.")==null);
        check(LaunchPolicy.directLaunch("open and play one match of Fortnite on my phone")==null);
        check(LaunchPolicy.directLaunch("Open and play 1 Casual Match of Dragon Ball Legends on my phone.")==null);
        check(!LaunchPolicy.inbound(id,id,id,"offline_tournament_plan","Storm Connections","queued",200,100));
        Map<String,String> apps=new HashMap<>();apps.put("com.a","OneNote");apps.put("com.b","Dragon Ball Legends");
        check("com.a".equals(LaunchPolicy.unique("OneNote",apps,"own")));
        check("com.b".equals(LaunchPolicy.unique("com.b",apps,"own")));
        apps.put("com.c","OneNote");check(LaunchPolicy.unique("OneNote",apps,"own")==null);
        check(LaunchPolicy.unique("com.a",apps,"com.a")==null);
        check(LaunchPolicy.inbound(id,id,id,"application_launch","OneNote","queued",200,100));
        check(!LaunchPolicy.inbound(id,id,id,"blender_plan","OneNote","queued",200,100));
        check(!LaunchPolicy.inbound(id,id,"x","application_launch","OneNote","queued",200,100));
        check(!LaunchPolicy.inbound(id,id,id,"application_launch","OneNote","queued",100,100));
        String legends="com.bandainamcoent.dblegends_ww";
        check(LaunchPolicy.unique("Dragon Ball Legends",apps,"own")==null);
        apps.remove("com.b");apps.put(legends,"DB LEGENDS");
        check(legends.equals(LaunchPolicy.unique("Dragon Ball Legends",apps,"own")));
        check(legends.equals(LaunchPolicy.unique("DB Legends",apps,"own")));
        apps.put("com.impostor","Dragon Ball Legends");
        check(LaunchPolicy.unique("Dragon Ball Legends",apps,"own")==null);
        TaskTicket t=new TaskTicket(id,id,"application_launch","Dragon Ball Legends",legends,200);
        check(t.queued(id,100));check(!t.queued("foreign",100));check(!t.queued(id,200));
        check(t.matches(id,id,"application_launch","Dragon Ball Legends",200));
        check(!t.matches(id,id,"application_launch","OneNote",200));
        check(!t.matches(id,id,"application_launch","Dragon Ball Legends",201));
        check(t.exactPackage(legends));check(!t.exactPackage("com.impostor"));
        TaskTicket game=new TaskTicket(id,id,"mobile_game_tracking","Dragon Ball Legends",legends,200,10,"pride_ranked");
        check(game.queued(id,100));check(game.planMatches(10,"pride_ranked"));
        check(!game.planMatches(9,"pride_ranked"));check(!game.planMatches(10,"ranked"));
        check(!new TaskTicket(id,id,"mobile_game_tracking","Dragon Ball Legends",legends,200,21,"ranked").queued(id,100));
        TaskTicket practice=new TaskTicket(id,id,"mobile_game_tracking","Athena Practice","own",200,10,"practice","builtin_practice");
        check(practice.builtin()&&practice.queued(id,100));
        check(!new TaskTicket(id,id,"mobile_game_tracking","Dragon Ball Legends",legends,200,10,"practice","builtin_practice").queued(id,100));
        PracticeMatch round=PracticeMatch.play("bbbbbbbbbbbbbbbbbbbbbbbb",1);
        check(round.initial==19&&round.result.equals("win"));check(round.moves.get(round.moves.size()-1).endsWith("0 tokens left."));
        System.out.println("PASS: Android launch and immutable approval policy");
    }
}
