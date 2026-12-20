(() => {
    const config = window.athenaSpriteConfig || {};
    const box = document.getElementById('sprite');
    const presence = document.getElementById('presence');
    const preview = document.getElementById('preview');
    const core = document.getElementById('core');

    const routes = {
        idle:'Idle',
        walk:'Walk',
        wave:'Wave',
        appear:'Wave',
        listening:'Listen',
        observe:'Listen',
        thinking:'Think',
        reply:'Talk',
        execute:'Idle'
    };

    const ready = {};

    let enabled = true;
    let state = 'idle';
    let direction = 0;
    let start = performance.now();
    let shown = '';
    let frame = -1;

    function render() {
        if (!enabled) return;

        const wanted = routes[state] || 'Idle';
        const row = config[wanted];
        const elapsed = performance.now()-start;

        let label = wanted;

        if (!row || !ready[label] ||
            (['wave','appear'].includes(state) &&
             elapsed >= row.durations.reduce((a,b)=>a+b,0))) {

            label = 'Idle';
        }

        if (!ready[label]) {
            box.hidden = true;
            preview.hidden = !preview.complete || !preview.naturalWidth;
            core.hidden = false;

            presence.classList.remove('sprite-mode');

            shown = '';
            frame = -1;

            return;
        }

        const durations = config[label].durations;
        const total = durations.reduce((a,b)=>a+b,0);

        let t = elapsed % total;
        let index = 0;

        while (index<7 && t>=durations[index]) {
            t-=durations[index++];
        }

        if (shown!==label) {
            box.style.backgroundImage = 'url("./sprite/'+label+'.webp")';
            shown=label;
            frame=-1;
        }

        if (index!==frame) {
            box.style.backgroundPosition =
                (index%4*100/3)+'% '+(index>=4?100:0)+'%';

            frame=index;
        }

        box.style.transform =
            label==='Walk' && direction>0 ? 'scaleX(-1)' : '';

        box.hidden=false;
        preview.hidden=true;
        core.hidden=true;

        presence.classList.add('sprite-mode');
    }

    window.athenaSpriteState = (s,dir) => {
        if (state!==s) {
            state=s;
            start=performance.now();
        }

        direction=dir;

        render();
    };

    window.athenaSpriteUse = yes => {
        enabled=!!yes;

        if (enabled) {
            presence.hidden=false;
            render();
        }
    };

    window.athenaWalkReady = () =>
        enabled ? !!ready.Walk : !!window.athena3DWalkReady;

    for (const label of ['Idle','Wave','Listen','Talk','Walk','Think']) {
        if (!config[label]) continue;

        const image=new Image();

        image.onload=()=>{
            ready[label]=true;
            render();
        };

        image.src='./sprite/'+label+'.webp';
    }

    setInterval(render,50);
})();