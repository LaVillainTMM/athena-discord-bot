import unittest
from desktopHandoff import tournament_intent,mobile_game_intent,manuscript_intent
class CommandRouting(unittest.TestCase):
    def test_exact_failed_variants(self):
        self.assertTrue(tournament_intent("Athena Start Storm Connections on Steam, on the laptop. a play local tournament, offline by yourself as player one. Max participants and Very Hard CPU Difficulty."))
        self.assertTrue(mobile_game_intent("open and play one match of Fortnite on my phone"))
        self.assertTrue(manuscript_intent('Open the Yazar app on my phone, read the entire 40,294 word draft for my book "Takes of the Last Shinigami" and tell me where to start fully recreating the entire book and storyline.'))
        self.assertFalse(manuscript_intent("Open Yazar on my phone"))
if __name__=='__main__':unittest.main()
