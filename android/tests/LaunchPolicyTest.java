import com.athena.companion.LaunchPolicy;
import java.util.*;
public class LaunchPolicyTest {
    static void check(boolean b){if(!b)throw new AssertionError();}
    public static void main(String[] args)throws Exception{
        String token=LaunchPolicy.newToken(),id=LaunchPolicy.id(token);
        check(LaunchPolicy.token(token));check(!LaunchPolicy.newToken().equals(token));
        String pair=LaunchPolicy.pairing(token,"Athena-Phone");
        check(pair.startsWith("Athena pair android "+id+" "));check(!pair.contains(token));
        check("Dragon Ball Legends".equals(LaunchPolicy.directLaunch("Athena, open Dragon Ball Legends")));
        check("".equals(LaunchPolicy.directLaunch("open https://example.com")));
        Map<String,String> apps=new HashMap<>();apps.put("com.a","OneNote");apps.put("com.b","Dragon Ball Legends");
        check("com.a".equals(LaunchPolicy.unique("OneNote",apps,"own")));
        check("com.b".equals(LaunchPolicy.unique("com.b",apps,"own")));
        apps.put("com.c","OneNote");check(LaunchPolicy.unique("OneNote",apps,"own")==null);
        check(LaunchPolicy.unique("com.a",apps,"com.a")==null);
        check(LaunchPolicy.inbound(id,id,id,"application_launch","OneNote","queued",200,100));
        check(!LaunchPolicy.inbound(id,id,id,"blender_plan","OneNote","queued",200,100));
        check(!LaunchPolicy.inbound(id,id,"x","application_launch","OneNote","queued",200,100));
        check(!LaunchPolicy.inbound(id,id,id,"application_launch","OneNote","queued",100,100));
        System.out.println("PASS: Android launch policy (14 assertions)");
    }
}
