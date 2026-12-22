# Athena Android companion — Stage 2AH13

Existing Discord identity, device registry, encrypted task ledger and shared speech are reused.
No separate Discord account, user token, device administrator, accessibility service, or always-on microphone.
Enable ATHENA_ANDROID_ENABLED=true alongside the existing device registry and handoff flags
on the deployed Railway backend. Keep the existing encryption key unchanged.
Build with Android Studio (SDK 35, AGP 8.7.3, Gradle 8.9, JDK 17 or compatible).
Open this android directory as a project and build a debug APK; no signing secret is committed.
Install only after approving the APK on your own Android device.

1. Open Athena on the phone and name the device. Copy pairing request.
2. Paste it into your PRIVATE existing Athena Discord DM. It contains a token digest, not the token.
3. Return to Athena and Verify pairing. The token is encrypted by Android Keystore and reused.
4. In the same Discord DM, type Athena devices to confirm the registered phone.
5. Send Athena open OneNote on my phone (or use an exact label/ID if multiple phones).
   In desktop Athena, type the same phone command or Send device task; approve sending.
6. Enable background request alerts once in Athena and allow Android notifications.
   Approve or deny the request via its notification; in-app approval remains available.
   The user-enabled foreground monitor checks every 30 seconds, retries connection failures,
   and can be stopped from its ongoing notification. No automatic execution is authorized.
   Android may suspend networking, stop the app, or delay alerts; relaunch after a force-stop
   or reboot. Notifications are not guaranteed when monitoring is unavailable.
   Launch requests expire in 10 minutes; launch_requested indicates the OS accepted the request,
   not that the app loaded fully. Show installed app names if a marketing name does not match.
7. Chat, Dictate (Android speech provider), and Speak last reply use the existing account
   and shared speech backend. Voice output depends on the configured backend provider.

Only visible, unlocked approval-window app launch/readiness is supported. No unattended or locked-screen launching,
gameplay, app-internal automation, remote shell, credential entry, system settings or installation.
The Android app does not yet originate jobs for other devices; use the existing Discord DM or desktop.
Pairing expires according to the existing 90-day registry policy. To revoke, in the same private DM
send Athena revoke android DEVICE_ID before forgetting the pairing locally. Revocation disables future
requests; it cannot undo actions already completed. Reinstalling or clearing data requires re-pairing.
