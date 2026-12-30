import type {SupabaseClient} from '@supabase/supabase-js';
import type {User as MTUser, UserStatus} from '@layer';
import {reconcilePeer} from '@stores/peers';
import {SERVICE_PEER_ID} from '@appManagers/constants';
import rootScope from '@lib/rootScope';

type HoviyatPeerUserRow = {
  peer_id: number | string;
  entity_uuid: string;
  username: string | null;
  display_name: string | null;
  photo_url: string | null;
  bio: string | null;
  verified: boolean | null;
  online: boolean | null;
  last_seen_at: string | null;
  is_contact: boolean;
  is_self: boolean;
};

type PeerIdentityRow = {entity_uuid: string; peer_id: number | string};
type ProfileSearchRow = {
  id: string;
  username: string;
  display_name: string;
  photo_url: string;
  bio: string;
  verified: boolean;
  online: boolean;
};

type DevicePhoneContact = {name: string; phone: string};
const PHONEBOOK_SYNC_INTERVAL_MS = 3 * 60 * 60 * 1000;

function normalizeContactPhone(value: unknown): string | undefined {
  const digits: Record<string,string> = {
    '۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9',
    '٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9'
  };
  let phone=String(value || '').replace(/[۰-۹٠-٩]/g,digit=>digits[digit] || digit)
    .trim().replace(/[\s().-]/g,'');
  if(phone.startsWith('00')) phone='+'+phone.slice(2);
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : undefined;
}

const statusOnlineSeconds = 120;

function asPeerId(value: unknown): number | undefined {
  if(typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  if(typeof value === 'string' && /^\d+$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  }
  if(value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    if(object._ === 'inputUserSelf') return undefined;
    if(typeof object.user_id === 'number') return asPeerId(object.user_id);
    if(typeof object.id === 'number' || typeof object.id === 'string') return asPeerId(object.id);
  }
  return undefined;
}

function toUser(row: HoviyatPeerUserRow): MTUser.user {
  const online = Boolean(row.online);
  const lastSeen = row.last_seen_at ? Math.floor(Date.parse(row.last_seen_at) / 1000) : 0;
  const status: UserStatus = online
    ? {_:'userStatusOnline', expires: Math.floor(Date.now() / 1000) + statusOnlineSeconds}
    : lastSeen > 0
      ? {_:'userStatusOffline', was_online:lastSeen}
      : {_:'userStatusEmpty'};

  const user = {
    _: 'user',
    id: Number(row.peer_id),
    pFlags: {
      self: row.is_self || undefined,
      contact: row.is_contact || undefined,
      verified: row.verified || undefined
    },
    first_name: row.display_name || row.username || '',
    last_name: '',
    username: row.username || undefined,
    photo: {_:'userProfilePhotoEmpty'},
    status,
    sortName: (row.display_name || row.username || '').toLocaleLowerCase()
  } as MTUser.user & {hoviyat_photo_url?: string; hoviyat_bio?: string};

  // Web K's Telegram file/thumbnail managers are intentionally not called here.
  // The custom fields let the HOVIYAT avatar renderer consume a protected URL later.
  user.hoviyat_photo_url = row.photo_url || undefined;
  user.hoviyat_bio = row.bio || undefined;
  return user;
}

export class HoviyatUsersManager {
  private readonly users: Record<number, MTUser.user> = Object.create(null);
  private readonly contacts = new Set<number>();
  private readonly blockedUsers = new Set<number>();
  private lastPhonebookSyncAt = 0;

  constructor(private readonly supabase: SupabaseClient) {}

  private async syncNativePhoneContacts(): Promise<number> {
    if(typeof window === 'undefined') return 0;
    const capacitor=(window as any).Capacitor;
    if(!capacitor?.isNativePlatform?.()) return 0;
    const nativeContacts=capacitor?.Plugins?.HoviyatContacts;
    if(typeof nativeContacts?.getContacts !== 'function') {
      throw new Error('HOVIYAT_NATIVE_CONTACTS_PLUGIN_UNAVAILABLE');
    }
    if(Date.now()-this.lastPhonebookSyncAt < PHONEBOOK_SYNC_INTERVAL_MS) {
      return 0;
    }

    const result=await nativeContacts.getContacts();
    const byPhone=new Map<string,DevicePhoneContact>();
    for(const entry of (result?.contacts || []) as DevicePhoneContact[]) {
      const phone=normalizeContactPhone(entry?.phone);
      if(!phone || byPhone.has(phone)) continue;
      byPhone.set(phone,{
        phone,
        name:String(entry?.name || '').trim().slice(0,80)
      });
      if(byPhone.size>=500) break;
    }

    let matchCount=0;
    if(byPhone.size) {
      const {data,error}=await this.supabase.rpc('match_hoviyat_phone_contacts',{
        p_contacts:[...byPhone.values()]
      });
      if(error) throw error;
      matchCount=Array.isArray(data) ? data.length : 0;
    }
    this.lastPhonebookSyncAt=Date.now();
    return matchCount;
  }

  async syncPhoneContacts(): Promise<number> {
    return await this.syncNativePhoneContacts();
  }

  private getHoviyatSystemUser(): MTUser.user {
    if(!this.users[SERVICE_PEER_ID]) {
      const user = {
        _: 'user',
        id: SERVICE_PEER_ID,
        pFlags: {verified:true, support:true},
        first_name: 'هویت',
        last_name: '',
        username: 'HOVIYAT',
        photo: {_:'userProfilePhotoEmpty'},
        status: {_:'userStatusEmpty'},
        sortName: 'هویت',
        hoviyat_logo_url: '/assets/img/logo.svg'
      } as MTUser.user & {hoviyat_logo_url:string};
      this.users[SERVICE_PEER_ID] = user;
      reconcilePeer(SERVICE_PEER_ID as any,user as any);
    }
    return this.users[SERVICE_PEER_ID];
  }

  private async currentUserUuid(): Promise<string> {
    const {data, error} = await this.supabase.auth.getUser();
    if(error) throw error;
    if(!data.user?.id) throw new Error('HOVIYAT_AUTH_REQUIRED');
    return data.user.id;
  }

  private async resolveUserPeerId(entityUuid: string): Promise<number> {
    const {data, error} = await this.supabase.rpc('resolve_hoviyat_peer_ids', {
      p_entity_type: 'user',
      p_entity_ids: [entityUuid]
    });
    if(error) throw error;
    const row = (data || []).find((item: PeerIdentityRow) => item.entity_uuid === entityUuid);
    const peerId = row ? Number(row.peer_id) : NaN;
    if(!Number.isSafeInteger(peerId) || peerId <= 0) throw new Error('HOVIYAT_PEER_ID_UNAVAILABLE');
    return peerId;
  }

  private async loadPeerUsers(peerIds: number[]): Promise<MTUser.user[]> {
    const ids = [...new Set(peerIds)].filter(id => Number.isSafeInteger(id) && id > 0);
    if(!ids.length) return [];

    const {data, error} = await this.supabase.rpc('get_hoviyat_peer_users', {p_peer_ids: ids});
    if(error) throw error;

    const rows = (data || []) as HoviyatPeerUserRow[];
    for(const row of rows) {
      const peerId = Number(row.peer_id);
      if(!Number.isSafeInteger(peerId) || peerId <= 0) continue;
      const user = toUser(row);
      this.users[peerId] = user;
      reconcilePeer(peerId as any,user as any);
      if(row.is_contact) this.contacts.add(peerId);
      else this.contacts.delete(peerId);
    }
    return rows.map(row => this.users[Number(row.peer_id)]).filter(Boolean);
  }

  private async loadUserForUuid(entityUuid: string): Promise<MTUser.user | undefined> {
    const peerId = await this.resolveUserPeerId(entityUuid);
    return (await this.loadPeerUsers([peerId]))[0];
  }

  async getSelf(): Promise<MTUser.user> {
    const uuid = await this.currentUserUuid();
    const user = await this.loadUserForUuid(uuid);
    if(!user?.pFlags.self) throw new Error('HOVIYAT_SELF_PROFILE_UNAVAILABLE');
    return user;
  }

  async updateMyOnlineStatus(offline:boolean):Promise<void> {
    if(typeof offline!=='boolean') return;
    let self:MTUser.user|undefined;
    try {
      self=await this.getSelf();
    } catch(error) {
      console.warn('[HOVIYAT_PRESENCE_SELF_UNAVAILABLE]',error);
      return;
    }

    try {
      const {error}=await this.supabase.rpc('set_my_hoviyat_online_status',{
        p_online:!offline
      });
      if(error) throw error;
    } catch(error) {
      // Presence is a non-critical side channel: never let it block messenger startup.
      console.warn('[HOVIYAT_PRESENCE_UPDATE_FAILED]',error);
      return;
    }

    const now=Math.floor(Date.now()/1000);
    self.status=offline
      ? {_:'userStatusOffline',was_online:now}
      : {_:'userStatusOnline',expires:now+statusOnlineSeconds};
    this.users[Number(self.id)]=self;
    reconcilePeer(Number(self.id) as any,self as any);
  }

  async getUser(id: unknown): Promise<MTUser.user | undefined> {
    if(id && typeof id === 'object' && (id as any)._ === 'user') return id as MTUser.user;
    if(id && typeof id === 'object' && (id as any)._ === 'inputUserSelf') return this.getSelf();

    const peerId = asPeerId(id);
    if(!peerId) return undefined;
    if(peerId===SERVICE_PEER_ID) return this.getHoviyatSystemUser();
    if(this.users[peerId]) return this.users[peerId];
    return (await this.loadPeerUsers([peerId]))[0];
  }

  getUsers(): Record<number, MTUser.user> {
    return this.users;
  }

  async getApiUsers(userIds: unknown[]): Promise<MTUser.user[]> {
    const peerIds: number[] = [];
    let needSelf = false;
    for(const value of userIds || []) {
      if(value && typeof value === 'object' && (value as any)._ === 'inputUserSelf') {
        needSelf = true;
        continue;
      }
      const peerId = asPeerId(value);
      if(peerId) peerIds.push(peerId);
    }

    const includeSystem = peerIds.includes(SERVICE_PEER_ID);
    const users = await this.loadPeerUsers(peerIds.filter(id=>id!==SERVICE_PEER_ID));
    if(includeSystem) users.push(this.getHoviyatSystemUser());
    if(needSelf) {
      const self = await this.getSelf();
      if(!users.some(user => user.id === self.id)) users.push(self);
    }
    return users;
  }

  async resolveUsername(username: string): Promise<MTUser.user | undefined> {
    const normalized = String(username || '').trim().replace(/^@/, '').toLowerCase();
    if(!/^[a-z0-9_]{3,20}$/.test(normalized)) return undefined;

    const {data, error} = await this.supabase.rpc('search_profile_by_username', {
      p_username: normalized
    });
    if(error) throw error;
    const profile = ((data || []) as ProfileSearchRow[])[0];
    if(!profile?.id) return undefined;
    return this.loadUserForUuid(profile.id);
  }

  resolveUserByUsername(username: string): Promise<MTUser.user | undefined> {
    return this.resolveUsername(username);
  }

  async hasUser(id: unknown, allowMin = false): Promise<boolean> {
    const user = await this.getUser(id);
    return Boolean(user && (allowMin || !user.pFlags?.min));
  }

  async isContact(id: unknown): Promise<boolean> {
    const peerId = asPeerId(id);
    if(!peerId) return false;
    if(this.contacts.has(peerId)) return true;
    const user = await this.getUser(peerId);
    return Boolean(user?.pFlags.contact);
  }

  async isRegularUser(id: unknown): Promise<boolean> {
    const user = await this.getUser(id);
    return Boolean(user && !user.pFlags.bot && !user.pFlags.deleted && !user.pFlags.support);
  }

  async isNonContactUser(id: unknown): Promise<boolean> {
    const user = await this.getUser(id);
    return Boolean(user && !user.pFlags.self && !user.pFlags.contact && !user.pFlags.bot);
  }

  async isBot(id: unknown): Promise<boolean> {
    const user = await this.getUser(id);
    return Boolean(user?.pFlags.bot);
  }

  async getUserStatus(id: unknown): Promise<UserStatus | undefined> {
    const user = await this.getUser(id);
    return user && !user.pFlags.self ? user.status : undefined;
  }

  async getUserStatusForSort(statusOrId: unknown): Promise<number> {
    const status = statusOrId && typeof statusOrId === 'object'
      ? statusOrId as UserStatus
      : (await this.getUser(statusOrId))?.status;
    if(!status) return 0;
    if(status._ === 'userStatusOnline') return 5;
    if(status._ === 'userStatusOffline') {
      const age = Math.max(0, Date.now() / 1000 - status.was_online);
      return age < 86400 ? 4 : age < 604800 ? 2 : 1;
    }
    if(status._ === 'userStatusRecently') return 3;
    if(status._ === 'userStatusLastWeek') return 2;
    if(status._ === 'userStatusLastMonth') return 1;
    return 0;
  }

  async isUserOnlineVisible(id: unknown): Promise<boolean> {
    return (await this.getUserStatusForSort(id)) > 3;
  }

  async getUserSearchText(id: unknown): Promise<string> {
    const user = await this.getUser(id);
    return user
      ? [user.first_name, user.last_name, user.username].filter(Boolean).join(' ')
      : '';
  }

  async getContacts(query = '', includeSaved = false, sortBy: 'name' | 'online' | 'none' | 'rating' = 'name'): Promise<number[]> {
    const ownerId = await this.currentUserUuid();
    const {data, error} = await this.supabase
      .from('hoviyat_contacts')
      .select('contact_id')
      .eq('owner_id', ownerId);
    if(error) throw error;

    const uuids = (data || []).map((row: {contact_id: string}) => row.contact_id).filter(Boolean);
    let peerIds: number[] = [];
    if(uuids.length) {
      const {data: mapped, error: mapError} = await this.supabase.rpc('resolve_hoviyat_peer_ids', {
        p_entity_type: 'user',
        p_entity_ids: uuids
      });
      if(mapError) throw mapError;
      peerIds = (mapped || []).map((row: PeerIdentityRow) => Number(row.peer_id));
      await this.loadPeerUsers(peerIds);
    }

    const needle = query.trim().replace(/^@/, '').toLocaleLowerCase();
    if(needle) {
      peerIds = peerIds.filter(peerId => {
        const user = this.users[peerId];
        const text = [user?.first_name, user?.last_name, user?.username].filter(Boolean).join(' ').toLocaleLowerCase();
        return text.includes(needle);
      });
    }

    if(sortBy === 'name') {
      peerIds.sort((a, b) => (this.users[a]?.sortName || '').localeCompare(this.users[b]?.sortName || ''));
    } else if(sortBy === 'online') {
      peerIds.sort((a, b) => Number(Boolean(this.users[b]?.status?._ === 'userStatusOnline')) - Number(Boolean(this.users[a]?.status?._ === 'userStatusOnline')));
    }

    if(includeSaved && /saved messages|پیام(?:‌| )های ذخیره/i.test(query)) {
      const self = await this.getSelf();
      peerIds = [Number(self.id), ...peerIds.filter(id => id !== Number(self.id))];
    }
    return peerIds;
  }

  async getContactsPeerIds(query?: string, includeSaved?: boolean, sortBy?: 'name' | 'online' | 'none' | 'rating', limit?: number): Promise<number[]> {
    const ids = await this.getContacts(query, includeSaved, sortBy);
    return limit ? ids.slice(0, limit) : ids;
  }

  async getBlocked(offset=0,limit=0,myStoriesFrom=false):Promise<{count:number;peerIds:number[]}> {
    const start=Math.max(0,Math.floor(Number(offset)||0));
    const pageSize=limit===0?100:Math.max(1,Math.min(100,Math.floor(Number(limit)||1)));
    const uid=await this.currentUserUuid();
    const flag=myStoriesFrom?'block_my_stories_from':'is_blocked';
    const {data,count,error}=await this.supabase
      .from('blocked_users')
      .select('blocked_id',{count:'exact'})
      .eq('blocker_id',uid)
      .eq(flag,true)
      .order('created_at',{ascending:false})
      .range(start,start+pageSize-1);
    if(error) throw error;
    const entityIds=(data||[]).map((row:any)=>row.blocked_id).filter(Boolean);
    let peerIds:number[]=[];
    if(entityIds.length){
      const {data:mapped,error:mapError}=await this.supabase.rpc('resolve_hoviyat_peer_ids',{
        p_entity_type:'user',
        p_entity_ids:entityIds
      });
      if(mapError) throw mapError;
      peerIds=(mapped||[]).map((row:PeerIdentityRow)=>Number(row.peer_id))
        .filter((id:number)=>Number.isSafeInteger(id)&&id>0);
      await this.loadPeerUsers(peerIds);
    }
    if(!myStoriesFrom) {
      this.blockedUsers.clear();
      for(const peerId of peerIds) this.blockedUsers.add(peerId);
    }
    return {count:Number(count||0),peerIds};
  }

  isBlocked(id:unknown):boolean {
    const peerId=asPeerId(id);
    return Boolean(peerId&&this.blockedUsers.has(peerId));
  }

  async toggleBlock(peerId:unknown,block:boolean,blockMyStoriesFrom?:boolean):Promise<void> {
    const numeric=asPeerId(peerId);
    if(!numeric||numeric===SERVICE_PEER_ID) throw new Error('HOVIYAT_INVALID_BLOCK_TARGET');
    const targetUserUuid=await this.getHoviyatUserUuid(numeric);
    const {data,error}=await this.supabase.rpc('set_my_user_block',{
      p_target_user:targetUserUuid,
      p_blocked:Boolean(block),
      p_block_my_stories_from:blockMyStoriesFrom===undefined?null:true
    });
    if(error) throw error;
    if(blockMyStoriesFrom===undefined) {
      if(block) this.blockedUsers.add(numeric);
      else this.blockedUsers.delete(numeric);
    }
    rootScope.dispatchEventSingle('peer_block',{
      peerId:numeric,
      blocked:Boolean(data),
      blockedMyStoriesFrom:blockMyStoriesFrom===undefined?undefined:Boolean(block)
    });
  }

  async getHoviyatUserUuid(id: unknown): Promise<string> {
    if(id && typeof id === 'object' && (id as any)._ === 'inputUserSelf') {
      return this.currentUserUuid();
    }
    const peerId=asPeerId(id);
    if(!peerId) throw new Error('HOVIYAT_INVALID_USER_PEER');
    const self=await this.getSelf();
    if(Number(self.id)===peerId) return this.currentUserUuid();
    const {data,error}=await this.supabase.rpc('get_hoviyat_peer_users',{
      p_peer_ids:[peerId]
    });
    if(error) throw error;
    const identity=(data||[]).find((row:any)=>Number(row.peer_id)===peerId) as HoviyatPeerUserRow|undefined;
    if(!identity?.entity_uuid) throw new Error('HOVIYAT_USER_IDENTITY_NOT_FOUND');
    return String(identity.entity_uuid);
  }

  getUserString(id: unknown): string {
    const peerId = asPeerId(id);
    if(!peerId) throw new Error('HOVIYAT_INVALID_PEER_ID');
    return 'u' + peerId;
  }

  async getUserId(value: unknown): Promise<number | undefined> {
    if(value && typeof value === 'object' && (value as any)._ === 'inputUserSelf') {
      return Number((await this.getSelf()).id);
    }
    return asPeerId(value);
  }
}
