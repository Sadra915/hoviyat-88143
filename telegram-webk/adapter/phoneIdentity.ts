import {hoviyatSupabase} from './supabaseClient';

export type HoviyatPhoneIdentity = {
  phone:string;
  verified:boolean;
  verified_at:string|null;
  discoverable:boolean;
};

const persianDigits='۰۱۲۳۴۵۶۷۸۹';
const arabicDigits='٠١٢٣٤٥٦٧٨٩';

export function normalizeHoviyatPhone(value:string):string {
  let phone=String(value||'').trim();
  phone=phone.replace(/[۰-۹٠-٩]/g,digit=>{
    const index=persianDigits.indexOf(digit);
    if(index>=0) return String(index);
    return String(arabicDigits.indexOf(digit));
  }).replace(/[\s().-]/g,'');
  if(phone.startsWith('00')) phone='+'+phone.slice(2);
  if(!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error('HOVIYAT_INVALID_PHONE_E164');
  return phone;
}

export async function getHoviyatPhoneIdentity():Promise<HoviyatPhoneIdentity|null> {
  const {data,error}=await hoviyatSupabase.rpc('get_my_phone_verification_status');
  if(error) throw error;
  const row=Array.isArray(data)?data[0]:data;
  if(!row?.phone) return null;
  return {
    phone:String(row.phone),
    verified:Boolean(row.verified),
    verified_at:row.verified_at||null,
    discoverable:Boolean(row.discoverable)
  };
}

export async function requestHoviyatPhoneVerification(phoneValue:string):Promise<string> {
  const phone=normalizeHoviyatPhone(phoneValue);
  const {data,error}=await hoviyatSupabase.auth.updateUser({phone});
  if(error) throw error;
  if(!data.user) throw new Error('HOVIYAT_PHONE_UPDATE_FAILED');
  return phone;
}

export async function verifyHoviyatPhoneNumber(phoneValue:string,otpValue:string):Promise<HoviyatPhoneIdentity> {
  const phone=normalizeHoviyatPhone(phoneValue);
  const token=String(otpValue||'').replace(/\s/g,'');
  if(!/^\d{6}$/.test(token)) throw new Error('HOVIYAT_INVALID_PHONE_OTP');
  const {data,error}=await hoviyatSupabase.auth.verifyOtp({
    phone,
    token,
    type:'phone_change'
  });
  if(error) throw error;
  if(!data.user?.phone_confirmed_at) throw new Error('HOVIYAT_PHONE_CONFIRMATION_MISSING');
  await hoviyatSupabase.auth.refreshSession();
  const identity=await getHoviyatPhoneIdentity();
  if(!identity?.verified||identity.phone!==phone) {
    throw new Error('HOVIYAT_PHONE_IDENTITY_NOT_SYNCED');
  }
  return identity;
}
