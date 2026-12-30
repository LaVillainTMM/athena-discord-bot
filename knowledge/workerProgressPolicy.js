// Optional bounded throughput: defaults preserve existing cost/lease behavior.
export function boundedBatch(raw,defaultSize,max){
  if(typeof raw!=="string"||!/^\d{1,3}$/.test(raw))return defaultSize;
  const n=Number(raw);return Number.isSafeInteger(n)&&n>=defaultSize&&n<=max?n:defaultSize;
}
// A cooldown must retain the unattempted source, not mark the entire batch done.
export function statisticsCheckpoint(start,advanced,capacity=36){
  if(!Number.isInteger(start)||start<0||start>=capacity)start=0;
  if(!Number.isInteger(advanced)||advanced<0||advanced>3)throw Error("Invalid statistics progress");
  return (start+advanced)%capacity;
}
