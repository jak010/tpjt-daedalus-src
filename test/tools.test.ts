import { expect, test } from 'vitest'
import { parseDns, parseHttp, parseListen, parsePing, parsePortLines } from '../src/main/tools'
import { parsePorts, parseTarget, parseUrl } from '../src/shared/tools'

test('대상 주소는 서버 명령에 넘겨도 안전한 글자만 받는다', () => {
  expect([' db.internal ', '10.0.0.5', '[2001:db8::1]', '::1'].map(parseTarget)).toEqual(['db.internal', '10.0.0.5', '2001:db8::1', '::1'])
  expect(parseTarget('한글.com')).toMatch(/^xn--/)
  for (const bad of ['', '-oProxy', "a'b", 'a b', 'a;b', '$(id)', 'a\nb', 'http://a', 'a:80']) expect(() => parseTarget(bad)).toThrow()
})
test('포트는 목록과 범위로 적고, 너무 많으면 거절한다', () => {
  expect(parsePorts('80, 443 8000-8002,80')).toEqual([80, 443, 8000, 8001, 8002])
  for (const bad of ['', '0', '70000', 'http', '90-80', '1-65535', '80;id']) expect(() => parsePorts(bad)).toThrow()
})
test('URL은 http만 받고, 따옴표를 없애며, 계정은 거절한다', () => {
  expect(parseUrl('api.example.com/health')).toBe('http://api.example.com/health')
  expect(parseUrl("https://a.com/?q='$(id)'\\")).not.toMatch(/['\\]/)
  for (const bad of ['', 'file:///etc/passwd', 'https://u:p@a.com']) expect(() => parseUrl(bad)).toThrow()
})

test('ping: Linux, macOS, busybox', () => {
  expect(parsePing('4 packets transmitted, 4 received, 0% packet loss, time 3004ms\nrtt min/avg/max/mdev = 0.41/0.52/0.63/0.08 ms')).toMatchObject({ state: 'ok', summary: '평균 0.5ms, 손실 0%' })
  expect(parsePing('4 packets transmitted, 3 packets received, 25.0% packet loss\nround-trip min/avg/max/stddev = 10.1/12.34/15.0/1.0 ms')).toMatchObject({ state: 'warn', summary: '평균 12.3ms, 손실 25%' })
  expect(parsePing('4 packets transmitted, 0 packets received, 100% packet loss').state).toBe('fail')
  expect(parsePing('ping: x: Name or service not known').summary).toBe('주소를 찾을 수 없습니다')
})
test('DNS: 중복을 없애고, 물어본 DNS 서버의 주소는 뺀다', () => {
  expect(parseDns('10.0.0.5 STREAM db\n10.0.0.5 DGRAM\n10.0.0.4 STREAM').summary).toBe('10.0.0.4, 10.0.0.5')
  expect(parseDns('Server: 10.0.0.2\nAddress: 10.0.0.2#53\n\nName: db\nAddress: 10.0.0.9').summary).toBe('10.0.0.9')
  expect(parseDns("Server: 10.0.0.2\nAddress: 10.0.0.2\n\n** server can't find db: NXDOMAIN").state).toBe('fail')
})
test('HTTP: curl과 wget', () => {
  expect(parseHttp('@http 301 0.0421 10.0.0.5 https://a.com/')).toEqual({ state: 'ok', summary: 'HTTP 301 (42ms, 10.0.0.5, → https://a.com/)' })
  expect(parseHttp('curl: (7) Failed to connect\n@http 000 0.001  ')).toMatchObject({ state: 'fail', summary: '연결할 수 없습니다' })
  expect(parseHttp("wget: can't connect to remote host (10.0.0.5): Connection refused")).toMatchObject({ state: 'fail', summary: '연결할 수 없습니다' })
  expect(parseHttp('  HTTP/1.1 503 Service Unavailable')).toMatchObject({ state: 'warn', summary: 'HTTP 503' })
})
test('열린 포트: ss, netstat, macOS', () => {
  const ss = `State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process
LISTEN 0 128 0.0.0.0:22 0.0.0.0:* users:(("sshd",pid=1,fd=3))
LISTEN 0 128 [::]:22 [::]:*
LISTEN 0 244 127.0.0.1:5432 0.0.0.0:*`
  expect(parseListen(ss).items).toEqual([{ label: '22', state: 'ok', note: 'sshd' }, { label: '5432', state: 'quiet', note: undefined }])
  const netstat = 'tcp 0 0 0.0.0.0:80 0.0.0.0:* LISTEN 12/nginx: master\ntcp6 0 0 ::1:631 :::* LISTEN -'
  expect(parseListen(netstat).items).toEqual([{ label: '80', state: 'ok', note: 'nginx' }, { label: '631', state: 'quiet', note: undefined }])
  const mac = 'tcp4 0 0 127.0.0.1.3000 *.* LISTEN\ntcp46 0 0 *.22 *.* LISTEN\nnode 9 me 20u IPv4 0x1 0t0 TCP 127.0.0.1:3000 (LISTEN)'
  expect(parseListen(mac).items).toEqual([{ label: '22', state: 'ok', note: undefined }, { label: '3000', state: 'quiet', note: 'node' }])
})
test('터널을 막은 서버의 포트 확인 결과', () => {
  expect(parsePortLines('@port 80 0\nbash: connect: Connection refused\n@port 81 1\n@port 82 124')).toEqual([
    { label: '80', state: 'ok', note: undefined }, { label: '81', state: 'fail', note: '거부됨' }, { label: '82', state: 'fail', note: '시간 초과' }
  ])
})
