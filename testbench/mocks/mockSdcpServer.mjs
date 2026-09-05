// Minimal mock of the Elegoo SDCP protocol surface (UDP discovery, WS
// control, HTTP upload) for testing a "rapid printer extension" plugin
// without touching real hardware. Ports are caller-supplied high ports, not
// the real 3000/3030/80/3031, so this never collides with a real printer or
// needs elevated privileges.
import dgram from 'node:dgram'
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { randomUUID } from 'node:crypto'

export function startMockSdcpServer({ discoveryPort, wsPort, uploadPort, mainboardId }) {
  const state = {
    nextStartPrintAck: 0,
    nextControlAck: 0,
    // Mirrors real firmware: an uploaded "foo.gcode" is stored (and listed)
    // as "/local//foo.gcode" -- the doubled slash is the firmware's own
    // concatenation quirk, observed against a real Centauri Carbon.
    storedFiles: [],
    statusPayload: {
      TempOfNozzle: 205,
      TempTargetNozzle: 210,
      TempOfHotbed: 59,
      TempTargetHotbed: 60,
      PrintInfo: { Status: 3, CurrentLayer: 42, TotalLayer: 100, Filename: 'test.gcode', ErrorNumber: 0 },
    },
  }

  const udp = dgram.createSocket('udp4')
  udp.on('message', (msg, rinfo) => {
    if (msg.toString('utf-8') !== 'M99999') return
    const reply = Buffer.from(
      JSON.stringify({
        Id: randomUUID(),
        Data: { Name: 'Mock Centauri Carbon', MachineName: 'Centauri Carbon', MainboardID: mainboardId, ProtocolVersion: 'V3.0.0', FirmwareVersion: 'V1.0.0-mock' },
      })
    )
    udp.send(reply, rinfo.port, rinfo.address)
  })
  udp.bind(discoveryPort)

  const wss = new WebSocketServer({ port: wsPort })
  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      let msg
      try {
        msg = JSON.parse(raw.toString())
      } catch {
        return
      }
      const cmd = msg?.Data?.Cmd
      if (cmd === 128) state.lastStartPrintPayload = msg?.Data?.Data
      const respond = (dataPayload) =>
        ws.send(
          JSON.stringify({
            Id: randomUUID(),
            Data: { Cmd: cmd, Data: dataPayload, RequestID: msg.Data.RequestID, MainboardID: mainboardId, TimeStamp: Date.now() },
            Topic: `sdcp/response/${mainboardId}`,
          })
        )

      if (cmd === 0) {
        // Status refresh: reply with an ack AND push the status message, matching real firmware behavior.
        respond({ Ack: 0 })
        ws.send(JSON.stringify({ Status: state.statusPayload, MainboardID: mainboardId, TimeStamp: Date.now(), Topic: `sdcp/status/${mainboardId}` }))
      } else if (cmd === 128) {
        respond({ Ack: state.nextStartPrintAck })
      } else if (cmd === 129 || cmd === 130 || cmd === 131) {
        respond({ Ack: state.nextControlAck })
      } else if (cmd === 258) {
        respond({ Ack: 0, FileList: state.storedFiles.map((name) => ({ name, type: 1, FileSize: 0 })) })
      } else {
        respond({ Ack: 0 })
      }
    })
  })

  const http_ = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/uploadFile/upload') {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        // Real firmware only lists a file after its LAST chunk lands; the
        // client's multipart body carries the filename in the "File" field's
        // filename= parameter, which is more parsing than this mock needs --
        // it just records every distinct filename= seen so the file list
        // reflects an upload after its first chunk, same as production.
        const body = Buffer.concat(chunks).toString('latin1')
        const match = body.match(/filename="([^"]+)"/)
        if (match) {
          const storedName = `/local//${match[1]}`
          if (!state.storedFiles.includes(storedName)) state.storedFiles.push(storedName)
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ code: '000000' }))
      })
      return
    }
    res.writeHead(404)
    res.end()
  })
  http_.listen(uploadPort)

  return {
    state,
    close: () =>
      Promise.all([
        new Promise((r) => udp.close(r)),
        new Promise((r) => wss.close(r)),
        new Promise((r) => http_.close(r)),
      ]),
  }
}
