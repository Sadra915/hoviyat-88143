import {beforeEach,describe,expect,it,vi} from 'vitest';

const mocks=vi.hoisted(()=>({
  signInWithPassword:vi.fn(),signUp:vi.fn(),resend:vi.fn(),
  resetPasswordForEmail:vi.fn(),updateUser:vi.fn(),signOut:vi.fn()
}));
vi.mock('./supabaseClient',()=>({
  hoviyatSupabase:{auth:{
    signInWithPassword:mocks.signInWithPassword,signUp:mocks.signUp,resend:mocks.resend,
    resetPasswordForEmail:mocks.resetPasswordForEmail,updateUser:mocks.updateUser,signOut:mocks.signOut
  }}
}));
import {
  requestHoviyatPasswordRecovery,resendHoviyatSignupEmail,
  signInWithHoviyatEmail,signUpWithHoviyatEmail,updateHoviyatPassword
} from './emailAuth';

const confirmedUser={id:'u-1',email:'person@example.com',email_confirmed_at:'2026-12-27T10:00:00Z'} as any;
beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubGlobal('window',{location:{href:'https://app.hoviyat.example/?old=1#token'}});
  mocks.signInWithPassword.mockResolvedValue({data:{user:confirmedUser,session:{access_token:'access'}},error:null});
  mocks.signUp.mockResolvedValue({data:{user:{...confirmedUser,email_confirmed_at:null},session:null},error:null});
  mocks.resend.mockResolvedValue({data:{},error:null});
  mocks.resetPasswordForEmail.mockResolvedValue({data:{},error:null});
  mocks.updateUser.mockResolvedValue({data:{user:confirmedUser},error:null});
  mocks.signOut.mockResolvedValue({error:null});
});

describe('HOVIYAT email authentication',()=>{
  it('signs in with a confirmed email and password',async()=>{
    const user=await signInWithHoviyatEmail(' Person@Example.com ','correct-password');
    expect(user.id).toBe('u-1');
    expect(mocks.signInWithPassword).toHaveBeenCalledWith({email:'person@example.com',password:'correct-password'});
  });
  it('rejects and locally signs out an unconfirmed email session',async()=>{
    mocks.signInWithPassword.mockResolvedValue({
      data:{user:{...confirmedUser,email_confirmed_at:null},session:{access_token:'temporary'}},error:null
    });
    await expect(signInWithHoviyatEmail('person@example.com','correct-password')).rejects.toThrow('HOVIYAT_EMAIL_NOT_CONFIRMED');
    expect(mocks.signOut).toHaveBeenCalledWith({scope:'local'});
  });
  it('creates an email account with profile metadata and a clean confirmation redirect',async()=>{
    const result=await signUpWithHoviyatEmail({
      email:' Person@Example.com ',password:'long-enough-password',username:'Sadra_Test',displayName:'Sadra'
    });
    expect(result.email).toBe('person@example.com');
    expect(mocks.signUp).toHaveBeenCalledWith({
      email:'person@example.com',password:'long-enough-password',
      options:{data:{username:'sadra_test',display_name:'Sadra'},emailRedirectTo:'https://app.hoviyat.example/'}
    });
  });
  it('fails closed when Supabase email confirmation is disabled',async()=>{
    mocks.signUp.mockResolvedValue({data:{user:confirmedUser,session:{access_token:'auto-session'}},error:null});
    await expect(signUpWithHoviyatEmail({
      email:'person@example.com',password:'long-enough-password',username:'sadra_test',displayName:'Sadra'
    })).rejects.toThrow('HOVIYAT_EMAIL_CONFIRMATION_MUST_BE_ENABLED');
    expect(mocks.signOut).toHaveBeenCalledWith({scope:'local'});
  });
  it('resends an email confirmation through Supabase Auth',async()=>{
    await resendHoviyatSignupEmail('Person@Example.com');
    expect(mocks.resend).toHaveBeenCalledWith({
      type:'signup',email:'person@example.com',options:{emailRedirectTo:'https://app.hoviyat.example/'}
    });
  });
  it('requests password recovery through Supabase Auth',async()=>{
    await requestHoviyatPasswordRecovery('Person@Example.com');
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith('person@example.com',{redirectTo:'https://app.hoviyat.example/?hoviyat_flow=recovery'});
  });
  it('updates the password after a recovery session is established',async()=>{
    await updateHoviyatPassword('another-long-password');
    expect(mocks.updateUser).toHaveBeenCalledWith({password:'another-long-password'});
  });
});
