// Identity and platform come from verified authentication.

export function clientPlatform(device){

  if(!device) return "desktop";

  const names={
    windows:"desktop",
    android:"mobile",
    web:"web",
    xbox:"xbox"
  };

  if(!Object.hasOwn(names,device.platform))
    throw Error("Unknown registered platform");

  return names[device.platform];
}

export function createChatLane(limit=2){

  const owners=new Set();

  return owner=>{

    if(typeof owner!=="string"||
       !owner||
       owners.size>=limit||
       owners.has(owner))
      return null;

    owners.add(owner);

    let released=false;

    return ()=>{
      if(!released){
        released=true;
        owners.delete(owner);
      }
    };
  };
}
