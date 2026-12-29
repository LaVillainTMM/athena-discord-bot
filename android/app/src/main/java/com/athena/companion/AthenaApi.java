package com.athena.companion;

import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;

final class AthenaApi {
    static final String BASE="https://athena-discord-bot-production.up.railway.app/api/client/";
    static JSONObject obj(Object... values) throws JSONException {
        JSONObject o=new JSONObject();
        for(int i=0;i<values.length;i+=2) o.put((String)values[i],values[i+1]);
        return o;
    }
    static JSONObject call(String token,String endpoint,JSONObject body) throws Exception {
        if(!LaunchPolicy.token(token)||!endpoint.matches("me|chat|speech|android/tasks|device-history|device-discord-dm-history"))
            throw new IllegalArgumentException("Invalid request");
        HttpsURLConnection c=(HttpsURLConnection)new URL(BASE+endpoint).openConnection();
        try{
            c.setInstanceFollowRedirects(false); c.setConnectTimeout(12000); c.setReadTimeout(65000);
            c.setRequestProperty("Authorization","Bearer "+token);
            c.setRequestProperty("Accept","application/json");
            if(body!=null){
                byte[] data=body.toString().getBytes(StandardCharsets.UTF_8);
                if(data.length>16000) throw new IOException("Request too large");
                c.setRequestMethod("POST"); c.setDoOutput(true);
                c.setRequestProperty("Content-Type","application/json; charset=utf-8");
                try(OutputStream out=c.getOutputStream()){ out.write(data); }
            }
            int status=c.getResponseCode();
            if(status!=200) throw new IOException("Athena HTTP "+status);
            try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[8192]; int n;
                while((n=in.read(buf))!=-1){
                    if(out.size()+n>2000000) throw new IOException("Response too large");
                    out.write(buf,0,n);
                }
                return new JSONObject(out.toString("UTF-8"));
            }
        }finally{c.disconnect();}
    }
    static JSONObject verify(String token) throws Exception {
        JSONObject result=call(token,"me",null),d=result.getJSONObject("device");
        if(!LaunchPolicy.id(token).equals(d.optString("id"))||
            !"android".equals(d.optString("platform"))||!"mobile".equals(d.optString("profile"))||
            result.optString("athenaUserId").isEmpty()||!result.optString("discordId").matches("[0-9]{17,20}"))
            throw new SecurityException("Wrong device or owner");
        JSONArray scopes=d.getJSONArray("scopes");
        if(scopes.length()!=2||!"owner_chat".equals(scopes.getString(0))||!"android_actions".equals(scopes.getString(1)))
            throw new SecurityException("Wrong mobile scopes");
        return result;
    }
}
