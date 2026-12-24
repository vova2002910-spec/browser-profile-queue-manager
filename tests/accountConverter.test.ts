import { describe, expect, it } from 'vitest'
import {
  CONVERTER_BLOCK_SEPARATOR,
  DEFAULT_CONVERTER_SETTINGS,
  convertAccountText
} from '../src/shared/accountConverter'

describe('account converter', () => {
  it('собирает блок с разделителем и подставляет uid в remark и tab', () => {
    const cookies = '[{"name":"c_user","value":"10001"}]'
    const input = `demo_user|demo_pass|${cookies}|Mozilla/5.0|10001`
    const result = convertAccountText(input, DEFAULT_CONVERTER_SETTINGS)

    expect(result.validCount).toBe(1)
    expect(result.invalidCount).toBe(0)
    expect(result.output).toContain(CONVERTER_BLOCK_SEPARATOR)
    expect(result.output).toContain('username=demo_user')
    expect(result.output).toContain('password=demo_pass')
    expect(result.output).toContain(`cookie=${cookies}`)
    expect(result.output).toContain('ua=Mozilla/5.0')
    expect(result.output).toContain('remark=UID: 10001 | Profile: https://www.facebook.com/profile.php?id=10001')
    expect(result.output).toContain(
      'tab=https://adsmanager.facebook.com/adsmanager,https://www.facebook.com/profile.php?id=10001'
    )
    expect(result.output).toContain('platform=facebook.com')
    expect(result.output).toContain('proxytype=noproxy')
  })

  it('если uid нет, подставляет username и не ломает валидные строки из-за ошибок', () => {
    const cookies = '[{"name":"c_user","value":"20002"}]'
    const input = [
      `alpha|pass-a|${cookies}|UA-A`,
      'broken|line|not-json|UA-B|9',
      `beta|pass-b|${cookies}|UA-B|30003`
    ].join('\n')

    const result = convertAccountText(input, { ...DEFAULT_CONVERTER_SETTINGS, namePrefix: 'demo', startIndex: 1 })

    expect(result.foundCount).toBe(3)
    expect(result.invalidCount).toBe(1)
    expect(result.validCount).toBe(2)
    expect(result.issues).toEqual([{ lineNumber: 2, reason: 'невалидный cookie JSON' }])
    expect(result.output).toContain('remark=UID: alpha | Profile: https://www.facebook.com/profile.php?id=alpha')
    expect(result.output).toContain('tab=https://adsmanager.facebook.com/adsmanager,https://www.facebook.com/profile.php?id=alpha')
    expect(result.output).toContain('name=demo 1')
    expect(result.output).toContain('name=demo 2')
    expect(result.output).not.toContain('broken')
  })
})
