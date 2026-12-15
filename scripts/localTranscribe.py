"""Offline transcription of one temporary, already decoded audio file."""

import json,os,sys
from pathlib import Path

os.environ['HF_HUB_OFFLINE']='1'
os.environ['TRANSFORMERS_OFFLINE']='1'

from faster_whisper import WhisperModel

def main():

    if len(sys.argv)!=3:
        raise ValueError('Expected audio and model directory')

    audio,model=map(Path,sys.argv[1:])

    if not audio.is_file() or audio.stat().st_size>4*1024*1024:
        raise ValueError('Invalid audio')

    if not all(
        (model/f).is_file()
        for f in ('model.bin','config.json','tokenizer.json')
    ):
        raise ValueError('Local model missing')

    engine=WhisperModel(

        str(model),

        device='cpu',

        compute_type='int8',

        cpu_threads=2,

        num_workers=1,

        local_files_only=True
    )

    segments,_=engine.transcribe(

        str(audio),

        language='en',

        beam_size=1,

        vad_filter=True,

        condition_on_previous_text=False
    )

    print(json.dumps({

        'text':' '.join(
            s.text.strip()
            for s in segments
        ).strip()

    },ensure_ascii=False))

if __name__=='__main__':
    main()
