
import {createHash,timingSafeEqual} from 'node:crypto';

export const COLLECTION='athena_registered_devices';
export const TTL=90*24*60*60*1000;

const idPattern=/^[a-f0-9]{24}$/;
const digestPattern=/^[a-f0-9]{64}$/;
const ownerPattern=/^\d{17,20}$/;

const platforms=[
  'windows','android','xbox','web'
];

export function parseDeviceToken(token) {

  if(typeof token!=='string') return null;

  const m=/^athena_registered_([a-f0-9]{24})\.([a-f0-9]{64})$/.exec(token);

  return m?{
    id:m[1],
    digest:createHash('sha256')
      .update(token)
      .digest('hex')
  }:null;
}

export function deviceScopes(platform,profile) {

  if(!platforms.includes(platform)) {
    throw Error('Invalid platform');
  }

  if(profile==='identity') return [];

  if(profile==='chat') {
    return ['owner_chat'];
  }

  if(profile==='desktop'&&platform==='windows') {

    return [
      'owner_chat',
      'owner_evidence',
      'desktop_actions'
    ];
  }

  if(profile==='mobile'&&platform==='android') return ['owner_chat','android_actions'];

  throw Error('Invalid platform/profile combination');
}

export function newDevice(
  {id,digest,owner,platform,profile,label},
  now=Date.now()
) {

  if(
    !idPattern.test(id||'') ||
    !digestPattern.test(digest||'') ||
    !ownerPattern.test(owner||'') ||
    typeof label!=='string' ||
    !/^[A-Za-z0-9 _.-]{1,48}$/.test(label) ||
    !label.trim()
  ) {
    throw Error('Invalid device metadata');
  }

  return {
    id,
    digest,
    owner,
    platform,
    profile,
    label,
    scopes:deviceScopes(platform,profile),
    status:'active',
    createdAt:now,
    expiresAt:now+TTL
  };
}

export async function authenticateRegisteredDevice(
  token,owner,load,now=Date.now()
) {

  const parsed=parseDeviceToken(token);

  if(
    !parsed ||
    !ownerPattern.test(owner||'')
  ) return null;

  const d=await load(parsed.id);

  if(
    !d ||
    d.id!==parsed.id ||
    d.owner!==owner ||
    d.status!=='active' ||
    !Number.isSafeInteger(d.expiresAt) ||
    d.expiresAt<=now ||
    !digestPattern.test(d.digest||'')
  ) return null;

  if(!timingSafeEqual(
    Buffer.from(parsed.digest,'hex'),
    Buffer.from(d.digest,'hex')
  )) return null;

  let expected;

  try {

    expected=deviceScopes(
      d.platform,d.profile
    );

  } catch {
    return null;
  }

  if(
    !Array.isArray(d.scopes) ||
    JSON.stringify(d.scopes)!==JSON.stringify(expected)
  ) return null;

  return {
    id:d.id,
    platform:d.platform,
    profile:d.profile,
    scopes:expected,
    expiresAt:d.expiresAt
  };
}
