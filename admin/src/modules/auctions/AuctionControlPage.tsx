import { useCallback, useEffect, useState } from 'react'
import { App, Button, Drawer, Input, Space, Statistic, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { ArrowLeftOutlined, PauseOutlined, PlayCircleOutlined, ReloadOutlined } from '@ant-design/icons'
import { useNavigate, useParams } from 'react-router-dom'
import { callAdmin } from '../../api/admin'
import type { AuctionBid, AuctionControlData, AuctionLot, AuctionTeam, ListResult } from '../../api/types'
import { StateView } from '../../components/StateView'
import { formatDateTime } from '../../utils/time'
import { AuctionSetup } from './AuctionSetup'
import { AuctionCompletionPanel } from './AuctionCompletionPanel'

const sessionStatus = { draft: '草稿', ready: '待开始', open_auction: '明标中', dark_auction: '暗标中', completed: '已完成', cancelled: '已取消' }
const lotStatus = { waiting: '等待', open_bidding: '明标中', sold: '已成交', open_unsold: '明标流拍', dark_auction: '暗标中', pending_reverse: '等待反选', unsold: '最终流拍', cancelled: '已终止' }
const bidStatus = { leading: '领先', outbid: '未成交', won: '成交', replaced: '已修改', reverse_candidate: '反选候选', cancelled: '已终止' }

function Countdown({ endAt, pausedAt, pausedRemainingMs }: { endAt?: string | null; pausedAt?: string | null; pausedRemainingMs?: number }) {
  const [now, setNow] = useState(0)
  useEffect(() => {
    const start = window.setTimeout(() => setNow(Date.now()), 0)
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => { window.clearTimeout(start); window.clearInterval(timer) }
  }, [])
  if (!now) return <span className="auction-countdown">--s</span>
  const remaining = pausedAt ? pausedRemainingMs || 0 : Math.max(0, (endAt ? Date.parse(endAt) : now) - now)
  return <span className={`auction-countdown ${pausedAt ? 'paused' : remaining <= 10000 ? 'urgent' : ''}`}>{pausedAt ? '暂停 · ' : ''}{Math.ceil(remaining / 1000)}s</span>
}

export function AuctionControlPage() {
  const { sessionId = '' } = useParams()
  const navigate = useNavigate()
  const { message, modal } = App.useApp()
  const [openData, setOpenData] = useState<AuctionControlData | null>(null)
  const [darkData, setDarkData] = useState<AuctionControlData | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [bidLot, setBidLot] = useState<AuctionLot | null>(null)
  const [bids, setBids] = useState<AuctionBid[]>([])
  const [bidsLoading, setBidsLoading] = useState(false)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const [openResult, darkResult] = await Promise.all([
        callAdmin<AuctionControlData>('getAuctionControl', { sessionId }),
        callAdmin<AuctionControlData>('getDarkAuctionControl', { sessionId })
      ])
      setOpenData(openResult)
      setDarkData(darkResult)
      setError(null)
    } catch (reason) {
      if (!silent) setError(reason instanceof Error ? reason.message : '控制台加载失败')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [sessionId])

  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])
  const status = openData?.session.status
  useEffect(() => {
    if (!status || !['open_auction', 'dark_auction'].includes(status)) return
    const timer = window.setInterval(() => { if (!busy) void load(true) }, 2000)
    return () => window.clearInterval(timer)
  }, [busy, load, status])

  async function run(action: string, lotId?: string) {
    setBusy(true)
    try {
      await callAdmin(action, { sessionId, ...(lotId ? { lotId } : {}) })
      await load(true)
      message.success('操作已完成')
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  function confirmRun(title: string, content: string, action: string, lotId?: string) {
    modal.confirm({ title, content, okButtonProps: { danger: true }, onOk: () => run(action, lotId) })
  }

  async function showBids(lot: AuctionLot) {
    setBidLot(lot)
    setBidsLoading(true)
    try {
      const result = await callAdmin<ListResult<AuctionBid>>('listAuctionBids', { sessionId, lotId: lot.id, limit: 100 })
      setBids(result.items)
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '报价加载失败')
    } finally {
      setBidsLoading(false)
    }
  }

  function undoLatestBid(lot: AuctionLot) {
    let reason = ''
    modal.confirm({
      title: '撤销最近一手出价？',
      content: <Input.TextArea rows={3} maxLength={200} placeholder="撤销原因（必填）" onChange={(event) => { reason = event.target.value }} />,
      okButtonProps: { danger: true },
      async onOk() {
        if (!reason.trim()) {
          message.warning('请填写撤销原因')
          return Promise.reject(new Error('reason-required'))
        }
        try {
          await callAdmin('undoAuctionBid', { sessionId, lotId: lot.id, reason: reason.trim() })
          message.success('最近一手已撤销，原领先者已恢复')
          await load(true)
        } catch (reasonValue) {
          message.error(reasonValue instanceof Error ? reasonValue.message : '撤销失败')
          return Promise.reject(reasonValue)
        }
      }
    })
  }

  function terminateSession() {
    let reason = ''
    modal.confirm({
      title: '终止并取消整场拍卖？',
      content: <div><p>将停止后续出价和结算，释放全部有效报价冻结，未结束拍品标记为已终止。已成交记录和临时阵容保留，之后可另行永久删除。</p><Input.TextArea rows={3} maxLength={200} placeholder="终止原因（必填）" onChange={(event) => { reason = event.target.value }} /></div>,
      okText: '终止并取消',
      okButtonProps: { danger: true },
      async onOk() {
        if (!reason.trim()) {
          message.warning('请填写终止原因')
          return Promise.reject(new Error('reason-required'))
        }
        try {
          const result = await callAdmin<{ releasedPoints: number }>('terminateAuctionSession', { sessionId, reason: reason.trim() })
          message.success(`拍卖已终止，释放冻结 ${result.releasedPoints}w`)
          await load(true)
        } catch (reasonValue) {
          message.error(reasonValue instanceof Error ? reasonValue.message : '终止失败')
          return Promise.reject(reasonValue)
        }
      }
    })
  }

  const teams = openData?.teams || darkData?.teams || []
  const currentLot = openData?.currentLot
  const paused = Boolean(openData?.session.pausedAt)
  const progress = status === 'dark_auction' || (status === 'completed' && darkData?.lots?.length)
    ? darkData?.progress
    : openData?.progress
  const teamColumns: ColumnsType<AuctionTeam> = [
    { title: '战队', dataIndex: 'teamName', width: 160 },
    { title: '总积分', dataIndex: 'totalPoints', width: 110, render: (value) => `${value}w` },
    { title: '冻结', dataIndex: 'frozenPoints', width: 100, render: (value) => `${value}w` },
    { title: '可用', dataIndex: 'availablePoints', width: 100, render: (value) => `${value}w` },
    { title: '阵容', width: 100, render: (_, row) => `${row.acquiredCount} / ${row.rosterSize}` },
    { title: '版本', dataIndex: 'version', width: 80 }
  ]
  const resultColumns: ColumnsType<AuctionLot> = [
    { title: '选手', width: 180, render: (_, row) => row.profile.nickname },
    { title: '阶段', dataIndex: 'round', width: 90, render: (value) => value === 1 ? '明标' : '暗标' },
    { title: '状态', dataIndex: 'status', width: 110, render: (value) => <Tag color={value === 'sold' ? 'teal' : 'default'}>{lotStatus[value as AuctionLot['status']]}</Tag> },
    { title: '归属', dataIndex: 'currentTeamName', width: 140, render: (value) => value || '—' },
    { title: '成交价', width: 110, render: (_, row) => row.status === 'sold' ? `${row.soldAmount || row.currentAmount || 0}w` : '—' },
    { title: '结算时间', dataIndex: 'settledAt', width: 170, render: formatDateTime },
    { title: '操作', width: 90, render: (_, row) => <Button size="small" onClick={() => showBids(row)}>报价</Button> }
  ]
  const darkColumns: ColumnsType<AuctionLot> = [
    { title: '选手', width: 180, render: (_, row) => <div><strong>{row.profile.nickname}</strong><div className="muted">{row.profile.displayGameId}</div></div> },
    { title: '状态', dataIndex: 'status', width: 110, render: (value) => <Tag color={value === 'sold' ? 'teal' : value === 'pending_reverse' ? 'gold' : 'default'}>{lotStatus[value as AuctionLot['status']]}</Tag> },
    { title: '起拍价', dataIndex: 'startPrice', width: 100, render: (value) => `${value}w` },
    { title: '最高/成交价', width: 120, render: (_, row) => row.status === 'dark_auction' ? '保密' : `${row.soldAmount || row.reverseAmount || 0}w` },
    { title: '归属/候选', width: 200, render: (_, row) => row.currentTeamName || (row.reverseCandidateTeamIds || []).join('、') || '—' },
    { title: '倒计时', width: 130, render: (_, row) => row.status === 'dark_auction' ? <Countdown endAt={row.endAt} pausedAt={row.pausedAt} pausedRemainingMs={row.pausedRemainingMs} /> : row.status === 'pending_reverse' ? <Countdown endAt={row.reverseEndAt} pausedAt={row.pausedAt} pausedRemainingMs={row.pausedRemainingMs} /> : '—' },
    { title: '操作', width: 160, render: (_, row) => <Space size={4}><Button size="small" onClick={() => showBids(row)}>报价</Button>{row.status === 'dark_auction' && row.currentBidId && <Button size="small" danger onClick={() => undoLatestBid(row)}>撤销</Button>}{row.status === 'pending_reverse' && <Button size="small" danger onClick={() => confirmRun('确认无人认领？', '反选不再自动超时。确认后该选手最终流拍，候选战队冻结将释放，然后进入下一位。', 'markDarkLotUnsold', row.id)}>无人认领</Button>}</Space> }
  ]
  const bidColumns: ColumnsType<AuctionBid> = [
    { title: '战队', dataIndex: 'teamName', width: 150 },
    { title: '金额', dataIndex: 'amount', width: 100, render: (value) => <strong>{value}w</strong> },
    { title: '状态', dataIndex: 'status', width: 110, render: (value) => <Tag>{bidStatus[value as AuctionBid['status']] || value}</Tag> },
    { title: '报价时间', dataIndex: 'createdAt', width: 180, render: formatDateTime }
  ]

  return (
    <div className="auction-control">
      <div className="auction-control-bar panel">
        <div>
          <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/auctions')}>返回场次</Button>
          <div className="auction-control-title"><h2>{openData?.session.name || '拍卖控制台'}</h2><Tag color={status === 'completed' ? 'default' : 'teal'}>{sessionStatus[status || 'draft']}</Tag>{progress && <Tag>第 {progress.current} / {progress.total} 位</Tag>}{paused && <Tag color="gold">已暂停</Tag>}</div>
        </div>
        <Space wrap>
          <Button icon={<ReloadOutlined />} disabled={busy} onClick={() => load()}>刷新</Button>
          {status === 'draft' && <Button type="primary" disabled={busy} onClick={() => modal.confirm({ title: '开始明标拍卖？', content: '开始前请确认队长、保底资金、身价和选手池。开始后顺序与身价快照锁定。', onOk: () => run('startAuctionSession') })}>开始明标</Button>}
          {['open_auction', 'dark_auction'].includes(status || '') && (paused
            ? <Button type="primary" icon={<PlayCircleOutlined />} disabled={busy} onClick={() => run('resumeAuctionSession')}>恢复</Button>
            : <Button icon={<PauseOutlined />} disabled={busy} onClick={() => run('pauseAuctionSession')}>暂停</Button>)}
          {['open_auction', 'dark_auction'].includes(status || '') && <Button danger disabled={busy} onClick={terminateSession}>终止并取消</Button>}
          {status === 'open_auction' && currentLot && <Button disabled={busy || paused} onClick={() => run('settleCurrentAuctionLot')}>结算到期</Button>}
          {status === 'open_auction' && currentLot && <Button danger disabled={busy || paused} onClick={() => confirmRun('提前结束当前明标？', '将按当前最高有效报价立即成交；无报价则流拍。', 'endCurrentAuctionLotNow')}>提前落槌</Button>}
          {status === 'open_auction' && !currentLot && <Button disabled={busy} onClick={() => run('settleAuctionMatchRewards')}>结算胜场奖励</Button>}
          {status === 'open_auction' && !currentLot && <Button type="primary" disabled={busy} onClick={() => run('startNextAuctionLot')}>开始下一位</Button>}
          {status === 'open_auction' && !currentLot && <Button disabled={busy} onClick={() => modal.confirm({ title: '进入暗标阶段？', content: '请确认所有明标拍品已结算。流拍选手将进入暗标池；没有流拍选手时直接完成拍卖。', onOk: () => run('startDarkAuction') })}>进入暗标</Button>}
          {status === 'dark_auction' && <Button disabled={busy || paused} onClick={() => run('settleDarkAuction')}>结算到期暗标</Button>}
          {status === 'dark_auction' && <Button danger disabled={busy || paused} onClick={() => confirmRun('提前截止全部暗标？', '所有仍在报价的暗标将立即截止并按规则结算。', 'endDarkAuctionNow')}>提前截止暗标</Button>}
        </Space>
      </div>
      <StateView loading={loading} error={error} onRetry={() => load()} empty={!openData} emptyText="拍卖场次不存在">
        {status === 'draft' && openData && <AuctionSetup session={openData.session} teams={teams} onChanged={() => load(true)} />}
        {status !== 'draft' && <>
          <div className="auction-dashboard-grid">
            <section className="panel auction-current-card">
              <div className="auction-section-heading"><div><h2>当前明标</h2><p>只展示当前选手，后续顺序不会返回控制台。</p></div>{currentLot && <Countdown endAt={currentLot.endAt} pausedAt={currentLot.pausedAt} pausedRemainingMs={currentLot.pausedRemainingMs} />}</div>
              {currentLot ? <div className="auction-current-content">
                <div className="auction-player-avatar">{currentLot.profile.nickname.slice(0, 1)}</div>
                <div className="auction-current-player"><h3>{currentLot.profile.nickname}</h3><p>{currentLot.profile.displayGameId || '未绑定游戏 ID'} · {currentLot.profile.currentRankLabel}</p></div>
                <div className="auction-price-grid"><Statistic title="起拍价" value={currentLot.startPrice} suffix="w" /><Statistic title="当前最高价" value={currentLot.currentAmount || 0} suffix="w" /><Statistic title="领先战队" value={currentLot.currentTeamName || '暂无报价'} /></div>
                <Space><Button onClick={() => showBids(currentLot)}>查看全场私密报价</Button>{currentLot.currentBidId && <Button danger onClick={() => undoLatestBid(currentLot)}>撤销最近一手</Button>}</Space>
              </div> : <div className="auction-empty-stage">{status === 'open_auction' ? '当前处于拍品间隙，可结算比赛奖励、开始下一位或进入暗标。' : '当前没有明标拍品。'}</div>}
            </section>
            <section className="panel auction-summary-card">
              <h2>场次进度</h2>
              <div className="auction-stat-grid"><Statistic title="等待明标" value={openData?.counts.waiting || 0} /><Statistic title="明标成交" value={openData?.counts.sold || 0} /><Statistic title="明标流拍" value={openData?.counts.openUnsold || 0} /><Statistic title="暗标成交" value={darkData?.counts.sold || 0} /><Statistic title="等待反选" value={darkData?.counts.pendingReverse || 0} /><Statistic title="最终流拍" value={darkData?.counts.unsold || 0} /></div>
            </section>
          </div>
          <section className="panel auction-table-panel"><div className="auction-section-heading"><div><h2>队长资金</h2><p>可用积分 = 总积分 − 冻结积分；实际出价还会扣除剩余名额保底。</p></div></div><Table rowKey="id" columns={teamColumns} dataSource={teams} pagination={false} scroll={{ x: 760 }} /></section>
          {status === 'dark_auction' || status === 'completed' ? <section className="panel auction-table-panel"><div className="auction-section-heading"><div><h2>暗标与反选</h2><p>拍卖师可查看全场报价；队长端和观战端不会收到这些私密金额。</p></div></div><Table rowKey="id" columns={darkColumns} dataSource={darkData?.lots || []} pagination={false} scroll={{ x: 1100 }} /></section> : null}
          <section className="panel auction-table-panel"><div className="auction-section-heading"><div><h2>已结算结果</h2><p>仅包含已成交或流拍拍品，不包含后续等待选手。</p></div></div><Table rowKey="id" columns={resultColumns} dataSource={[...(openData?.results || []), ...(darkData?.lots || []).filter((lot) => ['sold', 'unsold'].includes(lot.status))]} pagination={false} scroll={{ x: 1000 }} /></section>
          {openData && status === 'completed' && <AuctionCompletionPanel sessionId={sessionId} tournamentId={openData.session.tournamentId} onChanged={() => load(true)} />}
        </>}
      </StateView>
      <Drawer title={bidLot ? `${bidLot.profile.nickname} · 全场私密报价` : '报价记录'} open={Boolean(bidLot)} onClose={() => setBidLot(null)} width={720}>
        <Table rowKey="id" loading={bidsLoading} columns={bidColumns} dataSource={bids} pagination={false} />
      </Drawer>
    </div>
  )
}
