import {describe,expect,it} from 'vitest';
import {parseStorageLocation} from './mediaAttachment';

const PROJECT='https://ejftgzrrjttntbsapjgz.supabase.co';

describe('HOVIYAT private and legacy media locations',()=>{
  it('accepts current private storage URIs with the sender-scoped path',()=>{
    expect(parseStorageLocation('storage://chat-media/chat-uuid/user-uuid/0123456789abcdef0123456789abcdef-photo.png'))
      .toEqual({
        bucket:'chat-media',
        path:'chat-uuid/user-uuid/0123456789abcdef0123456789abcdef-photo.png'
      });
  });

  it('converts an old same-project public URL to a private-signing location',()=>{
    expect(parseStorageLocation(PROJECT+'/storage/v1/object/public/chat-media/chat-uuid/old-photo.png'))
      .toEqual({bucket:'chat-media',path:'chat-uuid/old-photo.png',legacy:true});
  });

  it('rejects a public URL from another host or non-HTTPS URL',()=>{
    expect(parseStorageLocation('https://attacker.example/storage/v1/object/public/chat-media/chat-uuid/file.png')).toBeUndefined();
    expect(parseStorageLocation('http://ejftgzrrjttntbsapjgz.supabase.co/storage/v1/object/public/chat-media/chat-uuid/file.png')).toBeUndefined();
  });

  it('rejects unknown buckets, malformed paths and query-only or non-storage URLs',()=>{
    expect(parseStorageLocation(PROJECT+'/storage/v1/object/public/avatars/user/file.png')).toBeUndefined();
    expect(parseStorageLocation('storage://chat-media/chat-uuid/file.png')).toBeUndefined();
    expect(parseStorageLocation('https://cdn.example/image.png')).toBeUndefined();
  });
});
