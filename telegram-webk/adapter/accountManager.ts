import type {SupabaseClient} from '@supabase/supabase-js';

type SessionRow={
  id:string;auth_session_id:string|null;device_id:string;device_label:string;user_agent:string;
  platform:string;system_version:string;app_version:string;created_at:string;last_active_at:string;
  revoked_at:string|null;call_requests_disabled:boolean;encrypted_requests_disabled:boolean;
  confirmed:boolean;is_current:boolean;
};

const DEFAULT_PREFS={authorization_ttl_days:0,account_ttl_days:0};
function asUnix(value:string):number {
  const ms=Date.parse(value);
  return Number.isFinite(ms)?Math.floor(ms/1000):Math.floor(Date.now()/1000);
}
function getDeviceId():string {
  const key='hoviyat_device_id';
  try {
    let value=localStorage.getItem(key);
    if(value&&/^[a-zA-Z0-9._:-]{12,128}$/.test(value)) return value;
    value=globalThis.crypto?.randomUUID?.()||('hv-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
    localStorage.setItem(key,value);
    return value;
  } catch {
    return globalThis.crypto?.randomUUID?.()||('hv-'+Date.now().toString(36));
  }
}
function deviceLabel():string {
  const ua=typeof navigator==='undefined'?'':navigator.userAgent;
  if(/Android/i.test(ua)) return 'HOVIYAT · Android';
  if(/iPhone|iPad/i.test(ua)) return 'HOVIYAT · iOS';
  if(/Windows/i.test(ua)) return 'HOVIYAT · Windows';
  if(/Mac OS/i.test(ua)) return 'HOVIYAT · macOS';
  return 'HOVIYAT · Browser';
}
function platform():string {
  if(typeof navigator==='undefined') return 'unknown';
  const ua=navigator.userAgent;
  if(/Android/i.test(ua)) return 'Android';
  if(/iPhone|iPad/i.test(ua)) return 'iOS';
  if(/Windows/i.test(ua)) return 'Windows';
  if(/Mac OS/i.test(ua)) return 'macOS';
  return 'Web';
}
function toAuthorization(row:SessionRow):any {
  return {
    _: 'authorization',
    hash: row.id,
    device_model: row.device_label||'هویت',
    platform: row.platform||'unknown',
    system_version: row.system_version||'',
    api_id: 0,
    app_name: 'هویت',
    app_version: row.app_version||'',
    date_created: asUnix(row.created_at),
    date_active: asUnix(row.last_active_at),
    ip: '',
    country: '',
    region: '',
    pFlags: {
      current: !!row.is_current,
      call_requests_disabled: !!row.call_requests_disabled,
      encrypted_requests_disabled: !!row.encrypted_requests_disabled,
      unconfirmed: !row.confirmed
    }
  };
}

export class HoviyatAccountManager {
  private currentSessionId?:string;
  private preferences=DEFAULT_PREFS;

  constructor(private readonly supabase:SupabaseClient) {}

  async syncCurrentDeviceSession():Promise<string> {
    const {data,error}=await this.supabase.rpc('sync_hoviyat_device_session',{
      p_device_id:getDeviceId(),
      p_device_label:deviceLabel(),
      p_platform:platform(),
      p_system_version:typeof navigator==='undefined'?'':navigator.userAgent.slice(0,64),
      p_app_version:'Web K / HOVIYAT'
    });
    if(error) throw error;
    if(typeof data!=='string') throw new Error('HOVIYAT_SESSION_SYNC_FAILED');
    this.currentSessionId=data;
    return data;
  }

  async getUnconfirmedAuthorizations():Promise<any[]> {
    const result=await this.getAuthorizations();
    return (result.authorizations||[])
      .filter((authorization:any)=>authorization.pFlags?.unconfirmed&&!authorization.pFlags?.current)
      .map((authorization:any)=>({
        hash:authorization.hash,
        date:Number(authorization.date_created||0),
        device:[authorization.device_model,authorization.platform].filter(Boolean).join(', '),
        location:[authorization.region,authorization.country].filter(Boolean).join(', ')
      }));
  }

  async getAuthorizations():Promise<any> {
    await this.syncCurrentDeviceSession();
    const [sessionsResult,prefsResult]=await Promise.all([
      this.supabase.rpc('get_my_hoviyat_device_sessions'),
      this.supabase.rpc('get_hoviyat_device_session_preferences')
    ]);
    if(sessionsResult.error) throw sessionsResult.error;
    if(prefsResult.error) throw prefsResult.error;
    this.preferences=(prefsResult.data?.[0]||DEFAULT_PREFS) as typeof DEFAULT_PREFS;
    const rows=(sessionsResult.data||[]) as SessionRow[];
    return {
      _: 'account.authorizations',
      authorization_ttl_days:Number(this.preferences.authorization_ttl_days||0),
      authorizations:rows.map(toAuthorization)
    };
  }

  async getAuthorizationTTL():Promise<number> {
    const {data,error}=await this.supabase.rpc('get_hoviyat_device_session_preferences');
    if(error) throw error;
    return Number(data?.[0]?.authorization_ttl_days||0);
  }

  async setAuthorizationTTL(days:number):Promise<void> {
    const value=Number(days);
    if(!Number.isSafeInteger(value)||value<0||value>365) throw new Error('HOVIYAT_INVALID_AUTHORIZATION_TTL');
    const {error}=await this.supabase.rpc('set_hoviyat_authorization_ttl',{p_days:value});
    if(error) throw error;
    this.preferences={...this.preferences,authorization_ttl_days:value};
  }

  async getAccountTTL():Promise<number> {
    const {data,error}=await this.supabase.rpc('get_hoviyat_device_session_preferences');
    if(error) throw error;
    return Number(data?.[0]?.account_ttl_days||0);
  }

  async setAccountTTL(days:number):Promise<void> {
    const value=Number(days);
    if(!Number.isSafeInteger(value)||value!==0) {
      throw new Error('Automatic account deletion is not enabled for HOVIYAT. Choose Never.');
    }
    const {error}=await this.supabase.rpc('set_hoviyat_default_account_ttl',{p_days:0});
    if(error) throw error;
  }

  async resetAuthorization(hash:string|number):Promise<boolean> {
    const id=String(hash);
    const {data,error}=await this.supabase.rpc('revoke_hoviyat_device_session',{p_session_id:id});
    if(error) throw error;
    if(id===this.currentSessionId) await this.supabase.auth.signOut({scope:'local'});
    return Boolean(data);
  }

  async resetAuthorizations():Promise<boolean> {
    const {error}=await this.supabase.rpc('revoke_other_hoviyat_device_sessions');
    if(error) throw error;
    return true;
  }

  async changeAuthorizationSettings(hash:string|number,options:{
    callRequestsDisabled?:boolean;encryptedRequestsDisabled?:boolean;confirmed?:boolean
  }):Promise<boolean> {
    const {data,error}=await this.supabase.rpc('change_hoviyat_device_session_settings',{
      p_session_id:String(hash),
      p_call_requests_disabled:options.callRequestsDisabled??null,
      p_encrypted_requests_disabled:options.encryptedRequestsDisabled??null,
      p_confirmed:options.confirmed??null
    });
    if(error) throw error;
    return Boolean(data);
  }

  async confirmUnconfirmedAuthorization(hash:string|number):Promise<boolean> {
    return this.changeAuthorizationSettings(hash,{confirmed:true});
  }

  async getPasskeys():Promise<never> {
    throw new Error('HOVIYAT_PASSKEY_BACKEND_UNAVAILABLE');
  }

  async deletePasskey(_id:string):Promise<never> {
    throw new Error('HOVIYAT_PASSKEY_BACKEND_UNAVAILABLE');
  }

  async getAuthorizationSessionStatus():Promise<boolean> {
    const {data,error}=await this.supabase.rpc('get_my_hoviyat_device_session_status');
    if(error) throw error;
    return Boolean(data?.[0]?.active);
  }
}
