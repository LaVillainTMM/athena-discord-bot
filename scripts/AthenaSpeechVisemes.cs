using System;
using System.Globalization;
using System.Speech.Synthesis;

public static class AthenaSpeechVisemes
{
    public static void Attach(SpeechSynthesizer synthesizer)
    {
        synthesizer.VisemeReached += OnViseme;
        Console.WriteLine("R");
        Console.Out.Flush();
    }

    private static void OnViseme(object sender, VisemeReachedEventArgs e)
    {
        try
        {
            Console.WriteLine(String.Format(
                CultureInfo.InvariantCulture,
                "V {0} {1} {2} {3}",
                e.Viseme,
                e.NextViseme,
                Math.Max(1, (int)Math.Round(e.Duration.TotalMilliseconds)),
                (int)Math.Round(e.AudioPosition.TotalMilliseconds)
            ));

            Console.Out.Flush();
        }
        catch (System.IO.IOException) { }
    }
}
