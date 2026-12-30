import {hoviyatSupabase} from './supabaseClient';

export type SecretChatPeer = {
  id:string;
  username:string;
  displayName:string;
  publicKey:JsonWebKey;
};
export type SecretChatListItem = {
  secretChatId:string;
  createdAt:string;
  lastMessageAt:string;
  peerId:string;
  peerUsername:string;
  peerDisplayName:string;
};
export type SecretMessage = {
  id:string;
  senderId:string;
  body:string;
  createdAt:string;
  broken?:boolean;
};
export type SecretChatConversation = {
  id:string;
  user_a:string;
  user_b:string;
  created_at:string;
  last_message_at:string;
};
type KeyRecord = {privateKey:CryptoKey;publicKey:CryptoKey;version:number};
type EncryptedMessage = {ciphertext:string;iv:string;salt:string;cryptoVersion:number};

const DB_NAME='hoviyat-secret-crypto';
const DB_VERSION=1;
const STORE='keys';
const PROTOCOL_VERSION=3;
const sharedSecretCache=new Map<string,Uint8Array>();
let cacheAccountId:string|null=null;

function base64(bytes:Uint8Array):string {
  let binary='';
  for(let i=0;i<bytes.length;i+=0x8000){
    binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+0x8000,bytes.length)));
  }
  return btoa(binary);
}
function unbase64(value:string):Uint8Array {
  return Uint8Array.from(atob(value),character=>character.charCodeAt(0));
}
function concatAad(chatId:string,senderId:string):Uint8Array {
  return new TextEncoder().encode('hoviyat-secret-v'+PROTOCOL_VERSION+'|'+chatId+'|'+senderId);
}
function asArrayBuffer(bytes:Uint8Array):ArrayBuffer {
  const copy=new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}
function fingerprintStorageKey(uid:string,peerId:string):string {
  return 'hoviyat-secret-peer-fp-v2:'+uid+':'+peerId;
}

function openKeyDatabase():Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB_NAME,DB_VERSION);
    request.onupgradeneeded=()=>{
      if(!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error('HOVIYAT_SECRET_KEY_DATABASE_FAILED'));
    request.onblocked=()=>reject(new Error('HOVIYAT_SECRET_KEY_DATABASE_BLOCKED'));
  });
}
async function readKeyRecord(uid:string):Promise<KeyRecord|undefined> {
  const db=await openKeyDatabase();
  try {
    return await new Promise((resolve,reject)=>{
      const request=db.transaction(STORE,'readonly').objectStore(STORE).get(uid);
      request.onsuccess=()=>resolve(request.result as KeyRecord|undefined);
      request.onerror=()=>reject(request.error||new Error('HOVIYAT_SECRET_KEY_READ_FAILED'));
    });
  } finally { db.close(); }
}
async function writeKeyRecord(uid:string,record:KeyRecord):Promise<void> {
  const db=await openKeyDatabase();
  try {
    await new Promise<void>((resolve,reject)=>{
      const transaction=db.transaction(STORE,'readwrite');
      transaction.objectStore(STORE).add(record,uid);
      transaction.oncomplete=()=>resolve();
      transaction.onerror=()=>reject(transaction.error||new Error('HOVIYAT_SECRET_KEY_WRITE_FAILED'));
      transaction.onabort=()=>reject(transaction.error||new Error('HOVIYAT_SECRET_KEY_WRITE_ABORTED'));
    });
  } finally { db.close(); }
}
const keyPairLoads=new Map<string,Promise<KeyRecord>>();
async function localKeyPair(uid:string):Promise<KeyRecord> {
  const pending=keyPairLoads.get(uid);
  if(pending) return pending;
  const loading=(async()=>{
    const existing=await readKeyRecord(uid);
    if(existing?.privateKey&&existing?.publicKey) return existing;
    const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
    const record:KeyRecord={privateKey:pair.privateKey,publicKey:pair.publicKey,version:PROTOCOL_VERSION};
    try {
      await writeKeyRecord(uid,record);
      return record;
    } catch(error) {
      // A second tab may have inserted the identity first. Reuse its winner;
      // never overwrite an already registered device identity.
      const winner=await readKeyRecord(uid);
      if(winner?.privateKey&&winner?.publicKey) return winner;
      throw error;
    }
  })();
  keyPairLoads.set(uid,loading);
  try { return await loading; }
  finally { if(keyPairLoads.get(uid)===loading) keyPairLoads.delete(uid); }
}
async function publicKeyJwk(uid:string):Promise<JsonWebKey> {
  const record=await localKeyPair(uid);
  return crypto.subtle.exportKey('jwk',record.publicKey);
}
async function deriveSharedSecret(peerPublicKey:JsonWebKey,uid:string,peerId:string):Promise<Uint8Array> {
  // A peer can rotate its public identity key. Never reuse a shared secret
  // derived from an older public key for the same account/peer pair.
  const peerKeyFingerprint=[peerPublicKey.kty,peerPublicKey.crv,peerPublicKey.x,peerPublicKey.y].join(':');
  const cachePrefix=uid+':'+peerId+':';
  const cacheKey=cachePrefix+peerKeyFingerprint;
  const cached=sharedSecretCache.get(cacheKey);
  if(cached) return cached;
  for(const [key,value] of sharedSecretCache.entries()) {
    if(key.startsWith(cachePrefix)&&key!==cacheKey) {
      value.fill(0);
      sharedSecretCache.delete(key);
    }
  }
  const record=await localKeyPair(uid);
  const remote=await crypto.subtle.importKey('jwk',peerPublicKey,{name:'ECDH',namedCurve:'P-256'},false,[]);
  const secret=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:remote},record.privateKey,256));
  sharedSecretCache.set(cacheKey,secret);
  return secret;
}
async function hkdfAesKey(secret:Uint8Array,salt:Uint8Array,info:string):Promise<CryptoKey> {
  const material=await crypto.subtle.importKey('raw',asArrayBuffer(secret),'HKDF',false,['deriveKey']);
  return crypto.subtle.deriveKey(
    {name:'HKDF',hash:'SHA-256',salt:asArrayBuffer(salt),info:asArrayBuffer(new TextEncoder().encode(info))},
    material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']
  );
}
async function encryptMessage(secret:Uint8Array,plaintext:string,chatId:string,senderId:string):Promise<EncryptedMessage> {
  const salt=crypto.getRandomValues(new Uint8Array(32));
  const innerIv=crypto.getRandomValues(new Uint8Array(12));
  const outerIv=crypto.getRandomValues(new Uint8Array(12));
  const aad=concatAad(chatId,senderId);
  const contentKey=await hkdfAesKey(secret,salt,'hoviyat/secret/content/1');
  const envelopeKey=await hkdfAesKey(secret,salt,'hoviyat/secret/envelope/2');
  const inner=await crypto.subtle.encrypt({name:'AES-GCM',iv:asArrayBuffer(innerIv),additionalData:asArrayBuffer(aad)},contentKey,asArrayBuffer(new TextEncoder().encode(plaintext)));
  const envelope=new TextEncoder().encode(JSON.stringify({v:PROTOCOL_VERSION,i:base64(new Uint8Array(innerIv)),c:base64(new Uint8Array(inner))}));
  const outer=await crypto.subtle.encrypt({name:'AES-GCM',iv:asArrayBuffer(outerIv),additionalData:asArrayBuffer(aad)},envelopeKey,asArrayBuffer(envelope));
  return {ciphertext:base64(new Uint8Array(outer)),iv:base64(new Uint8Array(outerIv)),salt:base64(salt),cryptoVersion:PROTOCOL_VERSION};
}
async function decryptMessage(secret:Uint8Array,row:any,chatId:string):Promise<string> {
  if(!row.salt) {
    const legacyKey=await crypto.subtle.importKey('raw',asArrayBuffer(secret),{name:'AES-GCM'},false,['decrypt']);
    const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv:asArrayBuffer(unbase64(String(row.iv)))},legacyKey,asArrayBuffer(unbase64(String(row.ciphertext))));
    return new TextDecoder().decode(plaintext);
  }
  const salt=unbase64(String(row.salt));
  const aad=concatAad(chatId,String(row.sender_id));
  const contentKey=await hkdfAesKey(secret,salt,'hoviyat/secret/content/1');
  const envelopeKey=await hkdfAesKey(secret,salt,'hoviyat/secret/envelope/2');
  const envelopeBytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:asArrayBuffer(unbase64(String(row.iv))),additionalData:asArrayBuffer(aad)},envelopeKey,asArrayBuffer(unbase64(String(row.ciphertext))));
  const envelope=JSON.parse(new TextDecoder().decode(envelopeBytes));
  if(envelope?.v!==PROTOCOL_VERSION) throw new Error('HOVIYAT_SECRET_CRYPTO_VERSION_UNSUPPORTED');
  const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv:asArrayBuffer(unbase64(String(envelope.i))),additionalData:asArrayBuffer(aad)},contentKey,asArrayBuffer(unbase64(String(envelope.c))));
  return new TextDecoder().decode(plaintext);
}
export async function getMySecretChatUserId():Promise<string> {
  const {data,error}=await hoviyatSupabase.auth.getUser();
  if(error) throw error;
  if(!data.user?.id) throw new Error('HOVIYAT_AUTH_REQUIRED');
  return data.user.id;
}
function samePublicIdentityKey(left:JsonWebKey|null|undefined,right:JsonWebKey|null|undefined):boolean {
  if(!left||!right) return false;
  return ['kty','crv','x','y'].every(field=>(left as any)[field]===(right as any)[field]);
}
async function publishMyPublicKey(uid:string):Promise<void> {
  const key=await publicKeyJwk(uid);
  const {data,error}=await hoviyatSupabase.rpc('publish_secret_public_key',{p_pubkey:key});
  if(error) throw error;
  if(!samePublicIdentityKey(data as JsonWebKey|null,key)) throw new Error('HOVIYAT_SECRET_PUBLIC_KEY_PUBLISH_FAILED');
}
export async function findSecretChatPeer(usernameInput:string):Promise<SecretChatPeer> {
  const username=String(usernameInput||'').trim().replace(/^@/,'').toLowerCase();
  if(!/^[a-z0-9_]{3,20}$/.test(username)) throw new Error('نام کاربری معتبر نیست.');
  const {data,error}=await hoviyatSupabase.rpc('get_secret_chat_peer_identity_by_username',{p_username:username});
  if(error) throw error;
  const row=Array.isArray(data)?data[0]:data;
  if(!row?.peer_id||!row?.peer_secret_pubkey) {
    throw new Error('کاربر پیدا نشد، کلید گفتگوی مخفی ندارد یا به‌دلیل مسدودسازی قابل دسترسی نیست.');
  }
  return {
    id:String(row.peer_id),
    username:String(row.peer_username||username),
    displayName:String(row.peer_display_name||row.peer_username||username),
    publicKey:row.peer_secret_pubkey as JsonWebKey
  };
}
export async function getSecretChatFingerprint(publicKey:JsonWebKey):Promise<string> {
  const canonical=JSON.stringify({crv:publicKey.crv,kty:publicKey.kty,x:publicKey.x,y:publicKey.y});
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical)));
  return Array.from(digest,value=>value.toString(16).padStart(2,'0')).join('').match(/.{1,4}/g)?.join(' ').toUpperCase()||'';
}
export async function checkSecretChatPeerTrust(uid:string,peer:SecretChatPeer):Promise<{fingerprint:string;previous:string|null;trusted:boolean;changed:boolean}> {
  const fingerprint=await getSecretChatFingerprint(peer.publicKey);
  const previous=localStorage.getItem(fingerprintStorageKey(uid,peer.id));
  return {fingerprint,previous,trusted:previous===fingerprint,changed:Boolean(previous&&previous!==fingerprint)};
}
export async function trustSecretChatPeerKey(uid:string,peer:SecretChatPeer,expectedFingerprint:string):Promise<void> {
  const fresh=await findSecretChatPeer(peer.username);
  const fingerprint=await getSecretChatFingerprint(fresh.publicKey);
  if(fresh.id!==peer.id||fingerprint!==expectedFingerprint) throw new Error('HOVIYAT_SECRET_PEER_KEY_CHANGED');
  localStorage.setItem(fingerprintStorageKey(uid,peer.id),fingerprint);
}
export async function openSecretChatByPeer(peer:SecretChatPeer):Promise<{chat:SecretChatConversation;sharedSecret:Uint8Array;peer:SecretChatPeer}> {
  const uid=await getMySecretChatUserId();
  await publishMyPublicKey(uid);
  const {data,error}=await hoviyatSupabase.rpc('get_or_create_secret_chat',{p_other_uid:peer.id});
  if(error) throw error;
  const chat=(Array.isArray(data)?data[0]:data) as SecretChatConversation;
  if(!chat?.id) throw new Error('HOVIYAT_SECRET_CHAT_CREATE_FAILED');
  const sharedSecret=await deriveSharedSecret(peer.publicKey,uid,peer.id);
  return {chat,sharedSecret,peer};
}
export async function listMySecretChats():Promise<SecretChatListItem[]> {
  const {data,error}=await hoviyatSupabase.rpc('list_my_secret_chats');
  if(error) throw error;
  return (Array.isArray(data)?data:[]).map((row:any)=>({
    secretChatId:String(row.secret_chat_id),
    createdAt:String(row.created_at),
    lastMessageAt:String(row.last_message_at),
    peerId:String(row.peer_id),
    peerUsername:String(row.peer_username||''),
    peerDisplayName:String(row.peer_display_name||row.peer_username||'کاربر')
  }));
}
export function watchMySecretChats(callback:(items:SecretChatListItem[])=>void,onError:(error:unknown)=>void=()=>undefined):()=>void {
  let stopped=false;
  let running=false;
  let pending=false;
  let unsubscriber=()=>{stopped=true;};
  const refresh=async()=>{
    if(stopped) return;
    if(running){pending=true;return;}
    running=true;
    try {
      do {
        pending=false;
        const items=await listMySecretChats();
        if(!stopped) callback(items);
      } while(pending&&!stopped);
    } catch(error) {
      if(!stopped) onError(error);
    } finally { running=false; }
  };
  void getMySecretChatUserId().then(uid=>{
    if(stopped) return;
    void refresh();
    const channel=hoviyatSupabase.channel('hoviyat-secret-chat-list:'+uid+':'+crypto.randomUUID())
      .on('postgres_changes',{event:'*',schema:'public',table:'secret_chats'},()=>void refresh())
      .subscribe();
    unsubscriber=()=>{stopped=true;void hoviyatSupabase.removeChannel(channel);};
  }).catch(error=>{if(!stopped)onError(error);});
  return ()=>unsubscriber();
}

export function newestFirstSecretMessagesToChronological<T>(rows:readonly T[]):T[] {
  return [...rows].reverse();
}

export function watchSecretMessages(secretChatId:string,sharedSecret:Uint8Array,callback:(messages:SecretMessage[])=>void,onError:(error:unknown)=>void=()=>undefined):()=>void {
  let stopped=false;
  let running=false;
  let pending=false;
  const refresh=async()=>{
    if(stopped) return;
    if(running){pending=true;return;}
    running=true;
    try {
      do {
        pending=false;
        const {data,error}=await hoviyatSupabase.from('secret_chat_messages')
          .select('id,sender_id,ciphertext,iv,crypto_version,salt,created_at')
          .eq('secret_chat_id',secretChatId)
          // Read the newest window, not the oldest 500 rows in long-lived chats.
          // The ID tiebreaker keeps page membership deterministic for equal timestamps.
          .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(500);
        if(error) throw error;
        const messages:SecretMessage[]=[];
        for(const row of newestFirstSecretMessagesToChronological(data||[])) {
          try {
            const body=await decryptMessage(sharedSecret,row,secretChatId);
            messages.push({id:String(row.id),senderId:String(row.sender_id),body,createdAt:String(row.created_at)});
          } catch {
            messages.push({id:String(row.id),senderId:String(row.sender_id),body:'این پیام با کلید فعلی قابل رمزگشایی نیست.',createdAt:String(row.created_at),broken:true});
          }
        }
        if(!stopped) callback(messages);
      } while(pending&&!stopped);
    } catch(error) {
      if(!stopped) onError(error);
    } finally {running=false;}
  };
  void refresh();
  const channel=hoviyatSupabase.channel('hoviyat-secret-chat-messages:'+secretChatId+':'+crypto.randomUUID())
    .on('postgres_changes',{event:'*',schema:'public',table:'secret_chat_messages',filter:'secret_chat_id=eq.'+secretChatId},()=>void refresh())
    .subscribe();
  return ()=>{stopped=true;void hoviyatSupabase.removeChannel(channel);};
}

export async function sendSecretChatText(secretChatId:string,sharedSecret:Uint8Array,peer:SecretChatPeer,text:string):Promise<void> {
  const body=String(text||'').trim().slice(0,2000);
  if(!body) return;
  const uid=await getMySecretChatUserId();
  const trusted=localStorage.getItem(fingerprintStorageKey(uid,peer.id));
  const fresh=await findSecretChatPeer(peer.username);
  const fingerprint=await getSecretChatFingerprint(fresh.publicKey);
  if(fresh.id!==peer.id||!trusted||trusted!==fingerprint) throw new Error('HOVIYAT_SECRET_PEER_KEY_NOT_TRUSTED');
  const encrypted=await encryptMessage(sharedSecret,body,secretChatId,uid);
  const {error}=await hoviyatSupabase.rpc('send_secret_message',{
    p_secret_chat_id:secretChatId,
    p_ciphertext:encrypted.ciphertext,
    p_iv:encrypted.iv,
    p_crypto_version:encrypted.cryptoVersion,
    p_salt:encrypted.salt
  });
  if(error) throw error;
}
export async function deleteSecretChat(secretChatId:string):Promise<void> {
  const {error}=await hoviyatSupabase.rpc('delete_secret_chat',{p_secret_chat_id:secretChatId});
  if(error) throw error;
}
export function clearSecretChatKeyCache():void {
  // Best-effort zeroization before dropping references to cached ECDH material.
  for(const secret of sharedSecretCache.values()) secret.fill(0);
  sharedSecretCache.clear();
  cacheAccountId=null;
}
hoviyatSupabase.auth.onAuthStateChange((_event,session)=>{
  const uid=session?.user?.id||null;
  if(uid!==cacheAccountId) {
    clearSecretChatKeyCache();
    cacheAccountId=uid;
  }
});
