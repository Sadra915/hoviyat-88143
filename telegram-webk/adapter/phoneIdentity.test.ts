import {beforeEach,describe,expect,it,vi} from 'vitest';

const mocks=vi.hoisted(()=>({
  updateUser:vi.fn(),
  verifyOtp:vi.fn(),
  refreshSession:vi.fn(),
  rpc:vi.fn()
}));
vi.mock('./supabaseClient',()=>({
  hoviyatSupabase:{
    auth:{
      updateUser:mocks.updateUser,
      verifyOtp:mocks.verifyOtp,
      refreshSession:mocks.refreshSession
    },
    rpc:mocks.rpc
  }
}));
import {
  getHoviyatPhoneIdentity,
  normalizeHoviyatPhone,
  requestHoviyatPhoneVerification,
  verifyHoviyatPhoneNumber
} from './phoneIdentity';

beforeEach(()=>{
  vi.clearAllMocks();
  mocks.updateUser.mockResolvedValue({data:{user:{id:'u-1'}},error:null});
  mocks.verifyOtp.mockResolvedValue({
    data:{user:{id:'u-1',phone:'+33123456789',phone_confirmed_at:'2026-12-27T10:00:00Z'}},error:null
  });
  mocks.refreshSession.mockResolvedValue({data:{session:{}},error:null});
  mocks.rpc.mockResolvedValue({
    data:[{phone:'+33123456789',verified:true,verified_at:'2026-12-27T10:00:00Z',discoverable:false}],
    error:null
  });
});

describe('HOVIYAT verified phone identity',()=>{
  it('normalizes Persian and Arabic numerals without guessing a country code',()=>{
    expect(normalizeHoviyatPhone('+۳۳ ۱ ۲۳۴ ۵۶ ۷۸۹')).toBe('+33123456789');
    expect(normalizeHoviyatPhone('٠٠٣٣١٢٣٤٥٦٧٨٩')).toBe('+33123456789');
    expect(()=>normalizeHoviyatPhone('06 12 34 56 78')).toThrow('HOVIYAT_INVALID_PHONE_E164');
  });

  it('requests Supabase Auth phone change using the E.164 identity',async()=>{
    await expect(requestHoviyatPhoneVerification('+۳۳ ۱ ۲۳۴ ۵۶ ۷۸۹')).resolves.toBe('+33123456789');
    expect(mocks.updateUser).toHaveBeenCalledWith({phone:'+33123456789'});
  });

  it('verifies the phone-change OTP then checks the private identity projection',async()=>{
    const result=await verifyHoviyatPhoneNumber('+33123456789','123456');
    expect(mocks.verifyOtp).toHaveBeenCalledWith({
      phone:'+33123456789',token:'123456',type:'phone_change'
    });
    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('get_my_phone_verification_status');
    expect(result).toEqual({
      phone:'+33123456789',verified:true,
      verified_at:'2026-12-27T10:00:00Z',discoverable:false
    });
  });

  it('rejects invalid codes before contacting Supabase',async()=>{
    await expect(verifyHoviyatPhoneNumber('+33123456789','123')).rejects.toThrow('HOVIYAT_INVALID_PHONE_OTP');
    expect(mocks.verifyOtp).not.toHaveBeenCalled();
  });

  it('does not expose phone data when no verified phone exists',async()=>{
    mocks.rpc.mockResolvedValue({data:[],error:null});
    await expect(getHoviyatPhoneIdentity()).resolves.toBeNull();
  });
});
