import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';

if(typeof globalThis.crypto?.subtle!=='object') {
  Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
}
if(typeof globalThis.btoa!=='function') {
  Object.defineProperty(globalThis,'btoa',{value:value=>Buffer.from(value,'binary').toString('base64'),configurable:true});
}
if(typeof globalThis.atob!=='function') {
  Object.defineProperty(globalThis,'atob',{value:value=>Buffer.from(value,'base64').toString('binary'),configurable:true});
}

const source=await readFile(new URL('../js/secret-crypto.js',import.meta.url),'utf8');
const moduleUrl='data:text/javascript;base64,'+Buffer.from(source,'utf8').toString('base64');
const cryptoModule=await import(moduleUrl);
const {encryptText,decryptText,getKeyFingerprint,SECRET_CRYPTO_VERSION}=cryptoModule;

assert.equal(SECRET_CRYPTO_VERSION,3,'the current legacy Secret Chat protocol version must remain v3');

const alice=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
const bob=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
const aliceSecret=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:bob.publicKey},alice.privateKey,256));
const bobSecret=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:alice.publicKey},bob.privateKey,256));
assert.deepEqual(aliceSecret,bobSecret,'both P-256 peers must derive the same shared secret');

const alicePublic=await crypto.subtle.exportKey('jwk',alice.publicKey);
const bobPublic=await crypto.subtle.exportKey('jwk',bob.publicKey);
assert.equal(await getKeyFingerprint(alicePublic),await getKeyFingerprint(alicePublic),'a public identity fingerprint must be stable');
assert.notEqual(await getKeyFingerprint(alicePublic),await getKeyFingerprint(bobPublic),'different public identity keys must have different fingerprints');

const context={chatId:'secret-chat-test-001',senderId:'sender-test-001'};
const first=await encryptText(aliceSecret,'پیام آزمایشی رمزگذاری‌شده',context);
const second=await encryptText(aliceSecret,'پیام آزمایشی رمزگذاری‌شده',context);
assert.equal(first.cryptoVersion,3);
assert.notEqual(first.salt,second.salt,'each message must use a fresh random salt');
assert.notEqual(first.iv,second.iv,'each message must use a fresh random IV');
assert.notEqual(first.ciphertext,second.ciphertext,'equal plaintext must not produce equal ciphertext');

const decoded=await decryptText(bobSecret,first.ciphertext,first.iv,first.salt,context);
assert.equal(decoded,'پیام آزمایشی رمزگذاری‌شده','the other ECDH peer must decrypt the message');

await assert.rejects(
  decryptText(bobSecret,first.ciphertext,first.iv,first.salt,{chatId:'different-chat',senderId:context.senderId}),
  'ciphertext authentication must fail when the chat ID is changed'
);
await assert.rejects(
  decryptText(bobSecret,first.ciphertext,first.iv,first.salt,{chatId:context.chatId,senderId:'different-sender'}),
  'ciphertext authentication must fail when the sender is changed'
);

const tamperedBytes=Uint8Array.from(atob(first.ciphertext),character=>character.charCodeAt(0));
tamperedBytes[Math.floor(tamperedBytes.length/2)]^=1;
const tamperedCiphertext=btoa(String.fromCharCode(...tamperedBytes));
await assert.rejects(
  decryptText(bobSecret,tamperedCiphertext,first.iv,first.salt,context),
  'tampered ciphertext must be rejected by AES-GCM authentication'
);

const legacyIv=crypto.getRandomValues(new Uint8Array(12));
const legacyKey=await crypto.subtle.importKey('raw',aliceSecret,{name:'AES-GCM'},false,['encrypt']);
const legacyCiphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:legacyIv},legacyKey,new TextEncoder().encode('legacy-v2')));
const legacyDecoded=await decryptText(
  bobSecret,
  btoa(String.fromCharCode(...legacyCiphertext)),
  btoa(String.fromCharCode(...legacyIv)),
  null,
  context
);
assert.equal(legacyDecoded,'legacy-v2','the v2 compatibility reader must still decrypt previously stored messages');

console.log('HOVIYAT SECRET CHAT CRYPTO ROUNDTRIP PASS (P-256 ECDH, v3 AES-GCM/HKDF, AAD, tamper rejection, v2 reader)');
