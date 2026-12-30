import pathlib
import unittest
import xml.etree.ElementTree as ET
import ast
BASE=pathlib.Path('android/app/src/main')
SRC=BASE/'java/com/athena/companion'
A='{http://schemas.android.com/apk/res/android}'
class NotificationRoutes(unittest.TestCase):
    def test_manifest_explicit_private_components(self):
        root=ET.parse(BASE/'AndroidManifest.xml').getroot()
        permissions={n.get(A+'name') for n in root.findall('uses-permission')}
        self.assertIn('android.permission.POST_NOTIFICATIONS',permissions)
        self.assertIn('android.permission.FOREGROUND_SERVICE_SPECIAL_USE',permissions)
        self.assertNotIn('android.permission.SYSTEM_ALERT_WINDOW',permissions)
        service=root.find('application/service')
        self.assertEqual(service.get(A+'exported'),'false')
        self.assertEqual(service.get(A+'foregroundServiceType'),'specialUse')
        approval=next(n for n in root.findall('application/activity') if n.get(A+'name')=='.TaskApprovalActivity')
        self.assertEqual(approval.get(A+'exported'),'false')
    def test_service_only_lists(self):
        source=(SRC/'RequestMonitor.java').read_text()
        self.assertIn('"action","list"',source)
        for forbidden in ('"action","claim"','"action","finish"','startActivity(','AppLauncher.launch('):
            self.assertNotIn(forbidden,source)
        self.assertIn('30000',source)
    def test_alert_consent_and_target_checks(self):
        alerts=(SRC/'RequestAlerts.java').read_text()
        for expected in ('PendingIntent.getActivity','FLAG_IMMUTABLE','setAuthenticationRequired(true)','setTimeoutAfter','Approve','Deny'):
            self.assertIn(expected,alerts)
        approval=(SRC/'TaskApprovalActivity.java').read_text()
        for expected in ('ticket.matches','ticket.queued','ticket.exactPackage','!visible()','"action","claim"','"action","finish"','"action","decline"'):
            self.assertIn(expected,approval)
        # New private tracker handoff may open only Athena's own explicit activity.
        self.assertEqual(approval.count('startActivity('),1)
        self.assertIn('new Intent(this,GameSessionActivity.class)',approval)
        self.assertIn('if(ticket.game())',approval)
        self.assertIn('samePlan(claimed)',approval)
    def test_desktop_syntax_and_android_version(self):
        ast.parse(pathlib.Path('AthenaDesktop.pyw').read_text(encoding='utf-8-sig'))
        self.assertGreaterEqual(int(__import__('re').search(r'versionCode\s+(\d+)',pathlib.Path('android/app/build.gradle').read_text()).group(1)),2)
if __name__=='__main__':unittest.main()
