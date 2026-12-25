import {describe, expect, it, vi} from 'vitest';
import type {SupabaseClient} from '@supabase/supabase-js';
import {HoviyatUsersManager} from '../hoviyat/usersManager';

const SELF_UUID = '00000000-0000-4000-8000-000000000001';
const OTHER_UUID = '00000000-0000-4000-8000-000000000002';

function makeClient() {
  const rpc = vi.fn(async (name: string, args: any): Promise<any> => {
    if(name === 'search_profile_by_username') {
      return {data:[{
        id:OTHER_UUID, username:'sadra_test', display_name:'Sadra Test',
        photo_url:null, bio:'', verified:false, online:true
      }], error:null};
    }
    if(name === 'resolve_hoviyat_peer_ids') {
      return {data:(args.p_entity_ids as string[]).map((id:string)=>({
        entity_uuid:id, peer_id:id === SELF_UUID ? 17 : 42
      })), error:null};
    }
    if(name === 'get_hoviyat_peer_users') {
      return {data:(args.p_peer_ids as number[]).filter((id:number)=>id===17||id===42).map((id:number)=>({
        peer_id:id,
        entity_uuid:id === 17 ? SELF_UUID : OTHER_UUID,
        username:id === 17 ? 'self_test' : 'sadra_test',
        display_name:id === 17 ? 'Self Test' : 'Sadra Test',
        photo_url:null as string|null,
        bio:'',
        verified:id === 42,
        online:id === 42,
        last_seen_at:id === 42 ? new Date().toISOString() : null,
        is_contact:id === 42,
        is_self:id === 17
      } as any)), error:null};
    }
    return {data:null,error:{message:'Unexpected RPC: '+name}};
  });

  const from = vi.fn((table:string) => {
    const chain:any = {
      select:vi.fn(() => chain),
      eq:vi.fn(async () => table === 'hoviyat_contacts'
        ? {data:[{contact_id:OTHER_UUID}],error:null}
        : {data:[],error:null})
    };
    return chain;
  });

  const client:any = {
    auth:{getUser:vi.fn(async () => ({data:{user:{id:SELF_UUID}},error:null}))},
    rpc,
    from
  };
  return {client:client as SupabaseClient, rpc, from};
}

describe('HOVIYAT Supabase user-manager bridge', () => {
  it('resolves the signed-in Supabase UUID to a stable Web K peer id', async () => {
    const {client} = makeClient();
    const manager = new HoviyatUsersManager(client);
    const self = await manager.getSelf();

    expect(self.id).toBe(17);
    expect(self.pFlags.self).toBe(true);
    expect(self._).toBe('user');
  });

  it('resolves an exact username through the server-authorized HOVIYAT RPCs', async () => {
    const {client, rpc} = makeClient();
    const manager = new HoviyatUsersManager(client);
    const user = await manager.resolveUserByUsername('@SADRA_TEST');

    expect(user?.id).toBe(42);
    expect(user?.username).toBe('sadra_test');
    expect(rpc).toHaveBeenCalledWith('search_profile_by_username',{p_username:'sadra_test'});
    expect(rpc).toHaveBeenCalledWith('resolve_hoviyat_peer_ids',{
      p_entity_type:'user',p_entity_ids:[OTHER_UUID]
    });
  });

  it('loads peer models in batches and does not fabricate a user for an unknown peer', async () => {
    const {client, rpc} = makeClient();
    const manager = new HoviyatUsersManager(client);
    const users = await manager.getApiUsers([42]);
    expect(users.map(user => user.id)).toEqual([42]);
    expect((await manager.getUser(9999))).toBeUndefined();
    expect(rpc).toHaveBeenCalledWith('get_hoviyat_peer_users',{p_peer_ids:[42]});
  });

  it('returns only the authenticated user’s contact ids from the RLS-backed table', async () => {
    const {client} = makeClient();
    const manager = new HoviyatUsersManager(client);
    const contacts = await manager.getContacts();
    expect(contacts).toEqual([42]);
    expect(await manager.isContact(42)).toBe(true);
  });

  it('keeps Telegram bot semantics disabled for HOVIYAT user identities', async () => {
    const {client} = makeClient();
    const manager = new HoviyatUsersManager(client);
    expect(await manager.isBot(42)).toBe(false);
    expect(await manager.isRegularUser(42)).toBe(true);
  });
});
