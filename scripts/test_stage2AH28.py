import unittest

from desktopVerifiedLaunch import command,execute,inspection


class VerifiedLaunchTest(unittest.TestCase):

    def test_routes(self):
        self.assertEqual(
            command("Athena, open Blender and verify it is running."),
            "Blender"
        )

        self.assertEqual(
            command("Athena start Tekken 8"),
            "Tekken 8"
        )

        for text in (
            "Athena open Dragon Ball Legends on my phone",
            "Athena open Blender and create a cube",
            "Athena finish creating your character animation in Blender",
            "Athena launch my script"
        ):
            self.assertIsNone(command(text))

    def test_inspect(self):
        self.assertEqual(
            inspection("Athena inspect controls in Blender"),
            "blender.exe"
        )

        self.assertIsNone(
            inspection("Athena inspect controls in powershell.exe")
        )

    def test_exact_target(self):
        seen=[]

        r=execute(
            ("exe","/opt/blender.exe","Blender"),
            lambda:True,
            lambda _:seen.append(1),
            lambda:["/opt/blender.exe"] if seen else []
        )

        self.assertEqual(r["status"],"window_verified")

    def test_no_guess(self):
        r=execute(
            ("steam","100","Game"),
            lambda:True,
            lambda _:None,
            lambda:[]
        )

        self.assertEqual(r["status"],"requested_unverified")

    def test_canceled(self):
        with self.assertRaises(PermissionError):
            execute(
                ("app","app-id","App"),
                lambda:False,
                lambda _:self.fail(),
                lambda:[]
            )
