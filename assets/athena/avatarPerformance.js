/* Adaptive budget for managed avatars with verified lightweight atlases. */
(() => {
    window.athenaRenderBudget = () => {
        let start=null, count=0, low=0, tier=0, prior=null;
        return {
            sample(now,hidden=false) {
                if (hidden || prior===null || now-prior>750) {
                    start=now; count=0; low=0; prior=now;
                    return tier;
                }
                prior=now;
                if (start===null) start=now;
                count++;
                if (now-start>=3000) {
                    const fps=count*1000/(now-start);
                    low=fps<20 ? low+1 : 0;
                    if (low>=2 && tier<2) { tier++; low=0; }
                    start=now; count=0;
                }
                return tier;
            }
        };
    };
})();
