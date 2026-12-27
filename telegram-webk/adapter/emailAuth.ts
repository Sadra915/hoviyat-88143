import type {User} from '@supabase/supabase-js';
import {hoviyatSupabase} from './supabaseClient';

export type HoviyatEmailSignup = {email:string;password:string;username:string;displayName:string};

function normalizedEmail(value:string):string {
  const email=String(value || '').trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('HOVIYAT_INVALID_EMAIL');
  return email;
}
function authRedirectUrl(flow?:'recovery'):string {
  if(typeof window==='undefined') throw new Error('HOVIYAT_AUTH_BROWSER_REQUIRED');
  const url=new URL(window.location.href);
  url.search='';
  url.hash='';
  if(flow) url.searchParams.set('hoviyat_flow',flow);
  return url.toString();
}
function normalizedUsername(value:string):string {
  const username=String(value || '').trim().toLowerCase().replace(/^@/,'');
  if(!/^[a-z0-9_]{3,20}$/.test(username)) throw new Error('HOVIYAT_INVALID_USERNAME');
  return username;
}

export async function signInWithHoviyatEmail(emailValue:string,password:string):Promise<User> {
  const email=normalizedEmail(emailValue);
  if(!password || password.length<8) throw new Error('HOVIYAT_INVALID_PASSWORD');
  const {data,error}=await hoviyatSupabase.auth.signInWithPassword({email,password});
  if(error) throw error;
  if(!data.user) throw new Error('HOVIYAT_AUTH_USER_MISSING');
  if(!data.user.email_confirmed_at) {
    await hoviyatSupabase.auth.signOut({scope:'local'});
    throw new Error('HOVIYAT_EMAIL_NOT_CONFIRMED');
  }
  return data.user;
}

export async function signUpWithHoviyatEmail(input:HoviyatEmailSignup):Promise<{user:User;email:string}> {
  const email=normalizedEmail(input.email);
  const username=normalizedUsername(input.username);
  if(String(input.password || '').length<10) throw new Error('HOVIYAT_PASSWORD_TOO_SHORT');
  const displayName=String(input.displayName || '').trim().slice(0,80) || username;
  const {data,error}=await hoviyatSupabase.auth.signUp({
    email,password:input.password,
    options:{data:{username,display_name:displayName},emailRedirectTo:authRedirectUrl()}
  });
  if(error) throw error;
  if(!data.user) throw new Error('HOVIYAT_SIGNUP_RESPONSE_INVALID');
  // Supabase returns a session on sign-up when Confirm Email is disabled.
  // This app requires verified email before the account can be activated.
  if(data.session) {
    await hoviyatSupabase.auth.signOut({scope:'local'});
    throw new Error('HOVIYAT_EMAIL_CONFIRMATION_MUST_BE_ENABLED');
  }
  return {user:data.user,email};
}

export async function resendHoviyatSignupEmail(emailValue:string):Promise<void> {
  const email=normalizedEmail(emailValue);
  const {error}=await hoviyatSupabase.auth.resend({
    type:'signup',email,options:{emailRedirectTo:authRedirectUrl()}
  });
  if(error) throw error;
}

export async function requestHoviyatPasswordRecovery(emailValue:string):Promise<void> {
  const email=normalizedEmail(emailValue);
  const {error}=await hoviyatSupabase.auth.resetPasswordForEmail(email,{redirectTo:authRedirectUrl('recovery')});
  if(error) throw error;
}

export async function updateHoviyatPassword(password:string):Promise<void> {
  if(String(password || '').length<10) throw new Error('HOVIYAT_PASSWORD_TOO_SHORT');
  const {data,error}=await hoviyatSupabase.auth.updateUser({password});
  if(error) throw error;
  if(!data.user) throw new Error('HOVIYAT_PASSWORD_UPDATE_FAILED');
}
