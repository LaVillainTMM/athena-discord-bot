package com.athena.companion;

import java.util.*;
import java.util.regex.*;
import java.security.*;
import java.nio.charset.StandardCharsets;

/** Platform-independent exact-match admission. Never interprets arbitrary intents or URLs. */
public final class LaunchPolicy {
    private LaunchPolicy() {}
    private static final Pattern TOKEN=Pattern.compile("athena_registered_([a-f0-9]{24})\\.([a-f0-9]{64})");
    private static final Pattern REQUEST=Pattern.compile("(?i)^(?:hey\\s+)?(?:athena[,\\s]+)?(?:open|start|launch)\\s+(.{1,100})$");
    public static boolean token(String value){ return value!=null&&TOKEN.matcher(value).matches(); }
    public static String id(String value){
        Matcher m=TOKEN.matcher(value==null?"":value);
        if(!m.matches()) throw new IllegalArgumentException("Invalid device token");
        return m.group(1);
    }
    private static String hex(byte[] b){
        StringBuilder s=new StringBuilder();
        for(byte v:b) s.append(String.format(Locale.ROOT,"%02x",v&255));
        return s.toString();
    }
    public static String newToken(){
        SecureRandom r=new SecureRandom(); byte[] id=new byte[12], secret=new byte[32];
        r.nextBytes(id); r.nextBytes(secret);
        return "athena_registered_"+hex(id)+"."+hex(secret);
    }
    public static String pairing(String token,String label) throws GeneralSecurityException {
        if(label==null||!label.matches("[A-Za-z0-9 _.-]{1,48}")||label.trim().isEmpty())
            throw new IllegalArgumentException("Invalid device label");
        return "Athena pair android "+id(token)+" "+hex(MessageDigest.getInstance("SHA-256")
            .digest(token.getBytes(StandardCharsets.UTF_8)))+" "+label.trim();
    }
    public static boolean appName(String value){
        return value!=null&&value.length()>=1&&value.length()<=100&&value.equals(value.trim())&&
            value.matches("[\\p{L}\\p{N}][\\p{L}\\p{N} ._:+()!&'-]*");
    }
    public static String directLaunch(String text){
        if(text==null||text.trim().matches("(?i)^(?:(?:hey\\s+)?athena[,\\s]+)?(?:open|start|launch)\\s+and\\s+(?:play|track|prepare)\\b.*"))return null;
        if(text.trim().matches("(?i)^(?:(?:hey\\s+)?athena[,\\s]+)?(?:open|start|launch) (?:the )?Yazar(?: app)? on (?:my |the )?(?:phone|mobile phone|android phone|tablet)\\s*[,.;]\\s*(?:and )?(?:read|review|analyze)\\b.*"))return null;
        Matcher m=REQUEST.matcher(text.trim());
        if(!m.matches()) return null;
        String goal=m.group(1).trim();
        return appName(goal)?goal:"";
    }
    public static boolean remoteLaunch(String text){return text!=null&&text.trim().matches("(?i)^(?:athena[,\\s]+)?(?:open|start|launch)\\s+.{1,100}\\s+on\\s+.{1,48}$");}
    private static String norm(String s){return java.text.Normalizer.normalize(s,java.text.Normalizer.Form.NFKC).trim().replaceAll("\\s+"," ").toLowerCase(Locale.ROOT);}
    public static String unique(String name,Map<String,String> labels,String own){
        if(!appName(name)) return null;
        Set<String> matches=new HashSet<>();
        for(Map.Entry<String,String> e:labels.entrySet()){
            if(!e.getKey().equals(own)&&(norm(e.getKey()).equals(norm(name))||norm(e.getValue()).equals(norm(name))))
                matches.add(e.getKey());
        }
        // Verified Play Store package; the installed launcher can use a shorter label.
        if(Arrays.asList("dragon ball legends","dragonball legends","db legends").contains(norm(name))){
            String official="com.bandainamcoent.dblegends_ww";
            if(!labels.containsKey(official)||official.equals(own))return null;
            if(!matches.isEmpty()&&(!matches.contains(official)||matches.size()!=1))return null;
            return official;
        }
        return matches.size()==1?matches.iterator().next():null;
    }
    public static boolean inbound(String id,String target,String own,String kind,String app,String status,long expiry,long now){
        return id!=null&&id.matches("[a-f0-9]{24}")&&own!=null&&own.equals(target)&&
            ("application_launch".equals(kind)||"application_readiness".equals(kind)||"mobile_game_tracking".equals(kind))&&
            appName(app)&&"queued".equals(status)&&expiry>now;
    }
}
