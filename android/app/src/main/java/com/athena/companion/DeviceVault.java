package com.athena.companion;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

/** Device token encrypted by Android Keystore, not copied to clipboard or logs. */
final class DeviceVault {
    private final SharedPreferences prefs;
    private static final String ALIAS="athena_device_key_v1";
    DeviceVault(Context c){ prefs=c.getSharedPreferences("athena_device",Context.MODE_PRIVATE); }
    private SecretKey key() throws Exception {
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore"); ks.load(null);
        if(ks.containsAlias(ALIAS)) return (SecretKey)ks.getKey(ALIAS,null);
        KeyGenerator g=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }
    String load() throws Exception {
        String value=prefs.getString("sealed",null);
        if(value==null) return null;
        String[] pieces=value.split("\\.",-1);
        if(pieces.length!=2) throw new IllegalStateException("Invalid saved pairing");
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(pieces[0],Base64.NO_WRAP)));
        String token=new String(c.doFinal(Base64.decode(pieces[1],Base64.NO_WRAP)),StandardCharsets.UTF_8);
        if(!LaunchPolicy.token(token)) throw new IllegalStateException("Invalid saved pairing");
        return token;
    }
    void save(String token) throws Exception {
        if(!LaunchPolicy.token(token)) throw new IllegalArgumentException("Invalid token");
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE,key());
        String data=Base64.encodeToString(c.getIV(),Base64.NO_WRAP)+"."+
            Base64.encodeToString(c.doFinal(token.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
        if(!prefs.edit().putString("sealed",data).commit()) throw new IllegalStateException("Pairing not saved");
    }
    void forget() throws Exception {
        if(!prefs.edit().remove("sealed").commit()) throw new IllegalStateException("Pairing not cleared");
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore"); ks.load(null); ks.deleteEntry(ALIAS);
    }
}
