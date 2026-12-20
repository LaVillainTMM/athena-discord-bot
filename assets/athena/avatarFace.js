/* Runtime-only face controls.
   Body actions keep their separate animation mixer. */

window.athenaFaceSpeech = active => {
    window.athenaFaceSpeaking = active === true;
};

window.athenaMakeFace = root => {
    const expected = {
        Athena_A:1,
        Athena_O:1,
        Athena_E:1,
        Athena_M:1,
        Athena_Smile:1,
        Athena_Frown:1,
        Athena_Blink:6,
        Athena_BrowUp:2,
        Athena_BrowDown:2
    };

    const controls = Object.fromEntries(
        Object.keys(expected).map(n=>[n,[]])
    );

    root.traverse(o=>{
        if (!o.morphTargetDictionary || !o.morphTargetInfluences) {
            return;
        }

        for (const [name,index] of Object.entries(o.morphTargetDictionary)) {
            if (Object.hasOwn(controls,name)
                && Number.isInteger(index)
                && index>=0
                && index<o.morphTargetInfluences.length) {

                controls[name].push(
                    [o.morphTargetInfluences,index]
                );
            }
        }
    });

    if (!Object.keys(expected).every(
        n=>controls[n].length===expected[n])) {

        return null;
    }

    const values=Object.fromEntries(
        Object.keys(expected).map(n=>[n,0])
    );

    return (state,seconds,dt)=>{
        const next={};

        const blinkPhase=seconds%4.2;

        next.Athena_Blink=Math.max(
            0,1-Math.abs(blinkPhase-3.88)/.14
        );

        if (state==='wave' || state==='appear') {
            next.Athena_Smile=.7;
            next.Athena_BrowUp=.5;

        } else if (state==='thinking') {
            next.Athena_BrowDown=.5;
            next.Athena_Frown=.15;

        } else if (state==='listening' || state==='observe') {
            next.Athena_BrowUp=.25;
        }

        if (window.athenaFaceSpeaking) {
            const sequence=[
                'Athena_A',
                'Athena_E',
                'Athena_O',
                'Athena_M',
                'Athena_A',
                'Athena_O'
            ];

            next.Athena_Smile=0;
            next.Athena_Frown=0;

            next[sequence[
                Math.floor(seconds*7)%sequence.length
            ]]=.75;
        }

        const t=Math.max(0,Math.min(1,dt*15));

        for (const name of Object.keys(expected)) {
            values[name]+=(
                Math.max(0,Math.min(1,next[name]||0))
                -values[name]
            )*t;

            for (const [influences,index] of controls[name]) {
                influences[index]=values[name];
            }
        }
    };
};