"""Offline speech recognition; retain one model for the private worker."""

import json,os,sys
from pathlib import Path
from contextlib import redirect_stdout

os.environ['HF_HUB_OFFLINE']='1'
os.environ['TRANSFORMERS_OFFLINE']='1'

from faster_whisper import WhisperModel

def load_model(model):

    if not all(
        (model/f).is_file()
        for f in ('model.bin','config.json','tokenizer.json')
    ):
        raise ValueError('Local model missing')

    return WhisperModel(

        str(model),

        device='cpu',

        compute_type='int8',

        cpu_threads=2,

        num_workers=1,

        local_files_only=True
    )

def transcribe(engine,audio):

    if not audio.is_file() or audio.stat().st_size>4*1024*1024:
        raise ValueError('Invalid audio')

    segments,_=engine.transcribe(

        str(audio),

        language='en',

        beam_size=1,

        vad_filter=True,

        condition_on_previous_text=False
    )

    text=' '.join(
        s.text.strip()
        for s in segments
    ).strip()

    if len(text)>6000:
        raise ValueError('Transcript too long')

    return text

def emit(obj):

    print(
        json.dumps(obj,ensure_ascii=False),
        flush=True
    )

def main():

    if len(sys.argv)!=3:
        raise ValueError('Expected audio or --worker and model directory')

    with redirect_stdout(sys.stderr):

        engine=load_model(Path(sys.argv[2]))

    if sys.argv[1]=='--worker':

        emit({'ready':True})

        for line in sys.stdin:

            if len(line)>8192:
                raise ValueError('Invalid request')

            req=json.loads(line)

            if (
                set(req)!={'id','path'} or
                type(req['id']) is not int or
                not isinstance(req['path'],str)
            ):
                raise ValueError('Invalid request')

            with redirect_stdout(sys.stderr):

                text=transcribe(
                    engine,
                    Path(req['path'])
                )

            emit({
                'id':req['id'],
                'text':text
            })

    else:

        with redirect_stdout(sys.stderr):

            text=transcribe(
                engine,
                Path(sys.argv[1])
            )

        emit({'text':text})

if __name__=='__main__':
    main()
