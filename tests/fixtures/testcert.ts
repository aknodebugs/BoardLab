// Selbst unterschriebenes Zertifikat für „localhost“, bei jedem Testlauf neu erzeugt: So liegt kein Schlüssel im Projekt, und der https-Weg
// (nur https, Weiterleitungen) lässt sich ohne Internet prüfen. Kleinster nötiger Aufbau nach RFC 5280, von Hand in DER geschrieben.
import { generateKeyPairSync, sign } from 'node:crypto'

const der = (tag: number, ...body: Uint8Array[]) => { const b = Buffer.concat(body), n = b.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), b]) }
const seq = (...b: Uint8Array[]) => der(0x30, ...b), oid = (hex: string) => der(6, Buffer.from(hex, 'hex')), utf8 = (s: string) => der(12, Buffer.from(s))
const time = (d: Date) => der(0x17, Buffer.from(d.toISOString().replace(/^20(\d\d)-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d).*/, '$1$2$3$4$5$6Z')))

export function testCert(): { key: string; cert: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), now = Date.now()
  const algo = seq(oid('2a8648ce3d040302')), name = seq(der(0x31, seq(oid('550403'), utf8('localhost'))))
  const ext = (id: string, critical: boolean, v: Buffer) => seq(oid(id), ...(critical ? [der(1, Buffer.from([255]))] : []), der(4, v))
  const body = seq(der(0xa0, der(2, Buffer.from([2]))), der(2, Buffer.from([1])), algo, name, seq(time(new Date(now - 864e5)), time(new Date(now + 864e5))), name, publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(ext('551d13', true, seq(der(1, Buffer.from([255])))), ext('551d11', false, seq(der(0x82, Buffer.from('localhost')))))))
  const cert = seq(body, algo, der(3, Buffer.from([0]), sign('sha256', body, privateKey)))
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, cert: `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n` }
}
