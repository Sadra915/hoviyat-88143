import type {SupabaseClient} from '@supabase/supabase-js';

type PrivacyRow={
  uid:string;
  privacy_rules:Record<string,any>;
  global_privacy_settings:any;
  default_auto_delete_period:number;
  auto_delete_by_peer:Record<string,number>;
  content_settings:any;
  phone_visibility:string;
  message_permission:string;
  call_permission:string;
  story_visibility:string;
  last_seen_visibility:string;
  profile_photo_visibility:string;
  chat_invite_permission:string;
  forward_permission:string;
};

const DEFAULT_GLOBAL={
  _:'globalPrivacySettings',
  pFlags:{},
  noncontact_peers_paid_stars:0
};

const DEFAULT_CONTENT={
  _:'account.contentSettings',
  pFlags:{}
};

const PRIVACY_PERMISSION_COLUMNS:Record<string,string>={
  inputPrivacyKeyPhoneNumber:'phone_visibility',
  inputPrivacyKeyPhoneCall:'call_permission',
  inputPrivacyKeyStatusTimestamp:'last_seen_visibility',
  inputPrivacyKeyProfilePhoto:'profile_photo_visibility',
  inputPrivacyKeyChatInvite:'chat_invite_permission',
  inputPrivacyKeyNoPaidMessages:'message_permission',
  inputPrivacyKeyStories:'story_visibility',
  inputPrivacyKeyForwards:'forward_permission',
  inputPrivacyKeyStory:'story_visibility',
  inputPrivacyKeyAbout:'profile_visibility'
};

function safePeriod(value:unknown):number {
  const period=Number(value);
  if(!Number.isSafeInteger(period)||period<0||period>31536000) {
    throw new Error('HOVIYAT_INVALID_AUTO_DELETE_PERIOD');
  }
  return period;
}

function safeJsonSize(value:unknown,max=65536):boolean {
  try{return new TextEncoder().encode(JSON.stringify(value)).length<=max;}catch{return false;}
}

function ruleCtor(input:string):string {
  return input.startsWith('inputPrivacyValue')?'privacyValue'+input.slice('inputPrivacyValue'.length):input;
}

function toStoredRule(rule:any):any {
  if(!rule||typeof rule!=='object'||typeof rule._!=='string') {
    throw new Error('HOVIYAT_INVALID_PRIVACY_RULE');
  }
  const ctor=rule._.replace(/^inputPrivacyValue/,'privacyValue');
  const supported=new Set([
    'privacyValueAllowAll','privacyValueAllowContacts','privacyValueAllowUsers','privacyValueDisallowAll',
    'privacyValueDisallowContacts','privacyValueDisallowUsers','privacyValueAllowChatParticipants',
    'privacyValueDisallowChatParticipants','privacyValueAllowCloseFriends','privacyValueAllowPremium',
    'privacyValueAllowBots','privacyValueDisallowBots'
  ]);
  if(!supported.has(ctor)) throw new Error('HOVIYAT_UNSUPPORTED_PRIVACY_RULE:'+rule._);
  const out:any={_ : ctor};
  if(ctor.endsWith('Users')) {
    const users=(rule.users||[]).map((user:any)=>{
      const id=typeof user==='number'||typeof user==='string'?Number(user):Number(user?.user_id??user?.id);
      if(!Number.isSafeInteger(id)||id<=0) throw new Error('HOVIYAT_INVALID_PRIVACY_USER');
      return id;
    });
    if(users.length>500) throw new Error('HOVIYAT_PRIVACY_LIST_TOO_LARGE');
    out.users=[...new Set(users)];
  }
  if(ctor.endsWith('ChatParticipants')) {
    const chats=(rule.chats||[]).map((chat:any)=>{
      const id=typeof chat==='number'||typeof chat==='string'?Number(chat):Number(chat?.channel_id??chat?.chat_id??chat?.id);
      if(!Number.isSafeInteger(id)||id<=0) throw new Error('HOVIYAT_INVALID_PRIVACY_CHAT');
      return id;
    });
    if(chats.length>500) throw new Error('HOVIYAT_PRIVACY_LIST_TOO_LARGE');
    out.chats=[...new Set(chats)];
  }
  return out;
}

function asUiRule(rule:any):any {
  if(!rule||typeof rule!=='object') return undefined;
  const ctor=String(rule._||'');
  const inputCtor=ctor.startsWith('privacyValue')?'inputPrivacyValue'+ctor.slice('privacyValue'.length):ctor;
  const out:any={_:inputCtor};
  if(Array.isArray(rule.users)) out.users=rule.users.map((id:any)=>({_:'inputUser',user_id:Number(id),access_hash:0}));
  if(Array.isArray(rule.chats)) out.chats=rule.chats.map((id:any)=>Number(id));
  return out;
}

function visibilityFromRules(rules:any[],fallback='contacts'):string {
  const list=Array.isArray(rules)?rules:[];
  if(list.some(rule=>rule?._==='privacyValueDisallowAll')) return 'nobody';
  if(list.some(rule=>rule?._==='privacyValueAllowAll')) return 'everyone';
  if(list.some(rule=>rule?._==='privacyValueAllowContacts'||rule?._==='privacyValueAllowUsers'||rule?._==='privacyValueAllowChatParticipants')) return 'contacts';
  return fallback;
}

export class HoviyatPrivacyManager {
  constructor(private readonly supabase:SupabaseClient) {}

  private async uid():Promise<string> {
    const {data,error}=await this.supabase.auth.getUser();
    if(error) throw error;
    if(!data.user?.id) throw new Error('HOVIYAT_AUTH_REQUIRED');
    return data.user.id;
  }

  private async row():Promise<PrivacyRow> {
    const uid=await this.uid();
    const {data,error}=await this.supabase.from('hoviyat_privacy_preferences')
      .select('*').eq('uid',uid).maybeSingle();
    if(error) throw error;
    if(data) return data as PrivacyRow;
    const {data:created,error:createError}=await this.supabase.from('hoviyat_privacy_preferences')
      .upsert({uid}).select('*').single();
    if(createError) throw createError;
    return created as PrivacyRow;
  }

  private async patch(fields:Record<string,unknown>):Promise<void> {
    const uid=await this.uid();
    const {error}=await this.supabase.from('hoviyat_privacy_preferences')
      .upsert({uid,...fields,updated_at:new Date().toISOString()},{onConflict:'uid'});
    if(error) throw error;
  }

  async getPrivacy(inputKey:string):Promise<any[]> {
    if(typeof inputKey!=='string'||!inputKey.startsWith('inputPrivacyKey')) {
      throw new Error('HOVIYAT_INVALID_PRIVACY_KEY');
    }
    const row=await this.row();
    const rules=row.privacy_rules?.[inputKey];
    if(Array.isArray(rules)&&rules.length) return rules.map(asUiRule).filter(Boolean);
    if(inputKey==='inputPrivacyKeyForwards') {
      const visibility=row.forward_permission==='nobody'?'inputPrivacyValueDisallowAll'
        :row.forward_permission==='contacts'?'inputPrivacyValueAllowContacts'
        :'inputPrivacyValueAllowAll';
      return [{_:visibility}];
    }
    const fallback=(inputKey==='inputPrivacyKeyPhoneNumber'||inputKey==='inputPrivacyKeyPhoneCall'||inputKey==='inputPrivacyKeyProfilePhoto')
      ? 'privacyValueAllowContacts'
      : 'privacyValueAllowContacts';
    return [{_:fallback.replace(/^privacyValue/,'inputPrivacyValue')}];
  }

  async setPrivacy(inputKey:string,rules:any[]):Promise<any[]> {
    if(typeof inputKey!=='string'||!inputKey.startsWith('inputPrivacyKey')) {
      throw new Error('HOVIYAT_INVALID_PRIVACY_KEY');
    }
    if(!Array.isArray(rules)||rules.length<1||rules.length>20) throw new Error('HOVIYAT_INVALID_PRIVACY_RULES');
    const stored=rules.map(toStoredRule);
    if(inputKey==='inputPrivacyKeyForwards'&&stored.some(rule=>
      !['privacyValueAllowAll','privacyValueAllowContacts','privacyValueDisallowAll'].includes(rule._)
    )) throw new Error('HOVIYAT_FORWARD_PRIVACY_EXCEPTIONS_NOT_SUPPORTED');
    const row=await this.row();
    const next={...(row.privacy_rules||{}),[inputKey]:stored};
    if(!safeJsonSize(next)) throw new Error('HOVIYAT_PRIVACY_RULES_TOO_LARGE');
    const column=PRIVACY_PERMISSION_COLUMNS[inputKey];
    const fields:Record<string,unknown>={privacy_rules:next};
    if(column) fields[column]=visibilityFromRules(stored,'contacts');
    await this.patch(fields);
    return stored.map(asUiRule);
  }

  async getGlobalPrivacySettings():Promise<any> {
    const row=await this.row();
    return structuredClone(row.global_privacy_settings||DEFAULT_GLOBAL);
  }

  async setGlobalPrivacySettings(settings:any):Promise<any> {
    if(!settings||settings._!=='globalPrivacySettings'||!settings.pFlags||typeof settings.pFlags!=='object') {
      throw new Error('HOVIYAT_INVALID_GLOBAL_PRIVACY_SETTINGS');
    }
    if(!safeJsonSize(settings,16384)) throw new Error('HOVIYAT_GLOBAL_PRIVACY_SETTINGS_TOO_LARGE');
    await this.patch({global_privacy_settings:settings});
    return structuredClone(settings);
  }

  async getDefaultAutoDeletePeriod():Promise<number> {
    const row=await this.row();
    return safePeriod(row.default_auto_delete_period||0);
  }

  async setDefaultAutoDeletePeriod(period:number):Promise<number> {
    const value=safePeriod(period);
    await this.patch({default_auto_delete_period:value});
    return value;
  }

  async getAutoDeletePeriodFor(peerId:number):Promise<number> {
    if(!Number.isSafeInteger(Number(peerId))||Number(peerId)===0) throw new Error('HOVIYAT_INVALID_PEER_ID');
    const {data,error}=await this.supabase.rpc('get_hoviyat_history_ttl',{p_peer_id:Number(peerId)});
    if(error) throw error;
    return safePeriod(data||0);
  }

  async setAutoDeletePeriodFor(peerId:number,period:number):Promise<void> {
    if(!Number.isSafeInteger(Number(peerId))||Number(peerId)===0) throw new Error('HOVIYAT_INVALID_PEER_ID');
    const value=safePeriod(period);
    const {error}=await this.supabase.rpc('set_hoviyat_history_ttl',{
      p_peer_id:Number(peerId),
      p_period_seconds:value
    });
    if(error) throw error;
    const row=await this.row();
    const next={...(row.auto_delete_by_peer||{})};
    if(value===0) delete next[String(peerId)];
    else next[String(peerId)]=value;
    await this.patch({auto_delete_by_peer:next});
  }

  async getContentSettings():Promise<any> {
    const row=await this.row();
    // HOVIYAT has no deployed age-verification provider; sensitive-content access stays disabled.
    const stored=row.content_settings||DEFAULT_CONTENT;
    return {
      _: 'account.contentSettings',
      ...stored,
      pFlags: {
        ...(stored.pFlags||{}),
        sensitive_enabled: undefined,
        sensitive_can_change: undefined
      }
    };
  }

  async setContentSettings(settings:any):Promise<void> {
    if(settings?.sensitive_enabled || settings?.pFlags?.sensitive_enabled) {
      throw new Error('HOVIYAT_AGE_VERIFICATION_UNAVAILABLE: Sensitive content cannot be enabled until HOVIYAT deploys an age-verification provider.');
    }
    await this.patch({content_settings:DEFAULT_CONTENT});
  }

  isSensitiveBlocked():boolean { return true; }
  getIgnoredRestrictionReasons():Set<string> { return new Set(); }

  async notifyAgeVerified():Promise<never> {
    throw new Error('HOVIYAT_AGE_VERIFICATION_UNAVAILABLE');
  }
}
