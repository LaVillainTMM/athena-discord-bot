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

window.athenaMakeFace = (root,advanced=false) => {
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

    if (advanced) {

        Object.assign(expected,{
            Athena_JawOpen:1,
            Athena_LipPucker:1,
            Athena_LipPress:1,
            Athena_Jaw:1
        });

        for (const side of ['L','R']) {

            for (const name of [
                'Smile','Cheek','BrowUp','BrowDown'
            ]) {
                expected['Athena_'+name+'.'+side]=1;
            }

            expected['Athena_Blink.'+side]=3;

            for (const dir of [
                'Left','Right','Up','Down'
            ]) {
                expected['Athena_Look'+dir+'.'+side]=2;
            }
        }
    }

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

        if (advanced) {

            // Do not apply combined and independent controls twice.

            next.Athena_Blink=0;

            const up=next.Athena_BrowUp||0;
            const down=next.Athena_BrowDown||(state==='execute'?.2:0);

            next.Athena_BrowUp=next.Athena_BrowDown=0;

            const friendly=state==='wave'||state==='appear';

            const focus=state==='thinking'||state==='execute';

            const attentive=state==='listening'||state==='observe';

            const speaking=window.athenaFaceSpeaking===true;

            const a=next.Athena_A||0;
            const o=next.Athena_O||0;
            const m=next.Athena_M||0;

            const opening=Math.min(1,a+o);

            next.Athena_JawOpen=.25*opening;
            next.Athena_Jaw=.35*opening;

            next.Athena_LipPucker=.22*o;
            next.Athena_LipPress=.10*m;

            const smile=(
                friendly?.28:attentive?.08:0
            )*(1-m)*(speaking?.5:1);

            if (speaking) next.Athena_Smile=0;

            for (const side of ['L','R']) {

                const phase=(
                    seconds+(side==='R'?.045:0)
                )%4.2;

                const blink=Math.max(
                    0,1-Math.abs(phase-3.88)/.14
                );

                next['Athena_Blink.'+side]=blink;

                next['Athena_BrowUp.'+side]=(
                    up*(side==='L'?1:.85)
                );

                next['Athena_BrowDown.'+side]=(
                    down*(side==='L'?.85:1)
                );

                next['Athena_Smile.'+side]=(
                    smile*(side==='L'?1:.8)
                );

                next['Athena_Cheek.'+side]=smile*.7;

                // Procedural, bounded local gaze shifts.

                const x=Math.sin(
                    seconds*.73+(side==='L'?0:.12)
                )*(focus?.35:attentive?.24:.12);

                const y=(
                    focus?.12:attentive?.07:0
                )+.11*Math.sin(seconds*.47);

                const visible=1-blink;

                next['Athena_LookLeft.'+side]=(
                    Math.max(0,x)*visible
                );

                next['Athena_LookRight.'+side]=(
                    Math.max(0,-x)*visible
                );

                next['Athena_LookUp.'+side]=(
                    Math.max(0,y)*visible
                );

                next['Athena_LookDown.'+side]=(
                    Math.max(0,-y)*visible
                );
            }
        }

        const t=Math.max(0,Math.min(1,dt*15));

        for (const name of Object.keys(expected)) {
            values[name]+=(
                Math.max(0,Math.min(1,next[name]||0))
                -values[name]
            )*(advanced && name.startsWith('Athena_Blink.')?Math.min(1,Math.max(0,dt*30)):t);

            for (const [influences,index] of controls[name]) {
                influences[index]=values[name];
            }
        }
    };
};

// Opt-in adapter for independently verified existing-rig exports.
// The generated-avatar path is unchanged.

window.athenaMakeExistingFace = (root,roles) => {

    const allowed=new Set([
        'A','O','E','M',
        'Blink','Blink.L','Blink.R',
        'Smile','Frown','BrowUp','BrowDown'
    ]);

    if (
        !Array.isArray(roles)
        || !roles.length
        || new Set(roles).size!==roles.length
        || roles.some(n=>!allowed.has(n))
        || (
            roles.includes('Blink')
            && (
                roles.includes('Blink.L')
                || roles.includes('Blink.R')
            )
        )
    ) return null;

    const names=new Set(roles);
    const controls=[];
    const found=new Set();

    let invalid=false;

    root.traverse(o=>{

        const influences=o.morphTargetInfluences;
        const dict=o.morphTargetDictionary;

        if (!dict || !influences) return;

        const indices=new Set();

        for (const [name,index] of Object.entries(dict)) {

            if (!name.startsWith('AthenaExisting_')) continue;

            const role=name.slice('AthenaExisting_'.length);

            if (
                !names.has(role)
                || !Number.isInteger(index)
                || index<0
                || index>=influences.length
                || indices.has(index)
            ) {

                invalid=true;
                continue;
            }

            indices.add(index);
            found.add(role);

            controls.push({role,influences,index});
        }
    });

    if (
        invalid
        || found.size!==names.size
    ) return null;

    return (state,seconds,dt)=>{

        if (
            !Number.isFinite(seconds)
            || !Number.isFinite(dt)
            || seconds<0
        ) return;

        const blink=Math.max(
            0,
            1-Math.abs(seconds%4.2-3.88)/.14
        );

        const next={
            Blink:blink,
            'Blink.L':blink,
            'Blink.R':blink
        };

        const talking=window.athenaFaceSpeaking===true;

        const mouth=speechMouth(seconds);

        ['A','O','E','M'].forEach(
            (n,i)=>next[n]=talking?mouth[i]:0
        );

        if (
            !talking
            && (state==='wave'||state==='appear')
        ) next.Smile=.6;

        if (
            !talking && state==='thinking'
        ) next.Frown=.15;

        if (
            state==='thinking'
        ) next.BrowDown=.35;

        if (
            state==='listening'
            || state==='observe'
        ) next.BrowUp=.25;

        const t=Math.min(
            1,Math.max(0,dt*20)
        );

        for (
            const {role,influences,index}
            of controls
        ) {

            if (
                !talking
                && ['A','O','E','M'].includes(role)
            ) {

                influences[index]=0;
                continue;
            }

            const old=Number.isFinite(influences[index])
                ?influences[index]:0;

            influences[index]=Math.max(
                0,
                Math.min(
                    1,
                    old+((next[role]||0)-old)*t
                )
            );
        }
    };
};
