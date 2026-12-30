import {afterEach,describe,expect,it,vi} from 'vitest';
import {HoviyatTimeManager} from './timeManager';

describe('HOVIYAT UI time manager',()=>{
  afterEach(()=>vi.restoreAllMocks());

  it('returns a Unix-second timestamp from the local clock',()=>{
    vi.spyOn(Date,'now').mockReturnValue(1_800_000_123_456);
    expect(new HoviyatTimeManager().getServerTime()).toBe(1_800_000_123);
  });

  it('uses zero MTProto offset in the independent HOVIYAT client',()=>{
    expect(new HoviyatTimeManager().getServerTimeOffset()).toBe(0);
  });

  it('converts an existing epoch timestamp without inventing a clock correction',()=>{
    expect(new HoviyatTimeManager().toServerTime(1_800_000_123)).toBe(1_800_000_123);
  });

  it('rejects invalid time inputs',()=>{
    expect(()=>new HoviyatTimeManager().toServerTime(Number.NaN)).toThrow('HOVIYAT_INVALID_TIMESTAMP');
    expect(()=>new HoviyatTimeManager().toServerTime(Number.POSITIVE_INFINITY)).toThrow('HOVIYAT_INVALID_TIMESTAMP');
  });
});
