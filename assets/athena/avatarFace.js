/* Runtime-only face controls.
   Body actions keep their separate animation mixer. */

// Approximate US-English SAPI viseme groups using the four existing mouth morphs.
const mouthShapes=['Athena_A','Athena_O','Athena_E','Athena_M'];

const sapiShapes=[
    [0,0,0,0], [.8,0,0,0], [1,0,0,0], [0,.8,0,0],
    [.15,0,.7,0], [0,.3,.5,0], [0,0,.9,0], [0,1,0,0],
    [0,.85,0,0], [.5,.4,0,0], [0,.5,.4,0], [.5,0,.4,0],
    [.35,0,0,0], [0,.35,.3,0], [0,0,.4,0], [0,0,.65,0],
    [0,.65,0,0], [0,0,.35,0], [0,0,0,.5], [0,0,.35,0],
    [.3,0,0,0], [0,0,0,1]
];

let speechFrame=null;

window.athenaFaceSpeech = frame => {
    if (typeof frame==='boolean') {
        frame={active:frame,mode:'fallback'};
    }
    window.athenaFaceSpeaking = frame?.active===true;
    speechFrame=null;

    if (!window.athenaFaceSpeaking) return;

    const mode=frame.mode;
    speechFrame={mode};
    const e=frame.event;

    if (mode==='timed' && Array.isArray(e) && e.length===4
        && e.every(Number.isInteger) && e[0]>=0 && e[0]<=21
        && e[1]>=0 && e[1]<=21 && e[2]>=1 && e[2]<=5000
        && e[3]>=0 && e[3]<=65000 && Number.isFinite(frame.age)
        && frame.age>=0 && frame.age<e[2]+100) {

        speechFrame.event=e;
        speechFrame.start=performance.now()-frame.age;
    }
};

function speechMouth(seconds) {
    if (!speechFrame) return sapiShapes[0];

    if (speechFrame.mode==='fallback') {
        const sequence=[1,6,8,21,2,7];
        return sapiShapes[sequence[Math.floor(seconds*7)%sequence.length]];
    }

    const e=speechFrame.event;
    if (!e) return sapiShapes[0];

    const elapsed=performance.now()-speechFrame.start;

    if (elapsed>=e[2]+100) return sapiShapes[0];
    if (e[0]===0) return sapiShapes[0];

    const blend=Math.max(
        0,Math.min(1,(elapsed/e[2]-.7)/.3)
    );

    return sapiShapes[e[0]].map(
        (v,i)=>v+(sapiShapes[e[1]][i]-v)*blend
    );
}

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
            next.Athena_Smile=0;
            next.Athena_Frown=0;
            const weights=speechMouth(seconds);
            mouthShapes.forEach((name,i)=>next[name]=weights[i]);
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