import { useCallback, useEffect, useState } from 'react'
import { App, Alert, Button, Card, Input, InputNumber, Modal, Select, Space, Table, Tag, Upload } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { CheckOutlined, RollbackOutlined, UploadOutlined } from '@ant-design/icons'
import { callAdmin } from '../../api/admin'
import { championName } from '../../api/champion-names'
import { callReplay, hashReplayFile, uploadReplayFile } from '../../api/replay'
import type {
  GameItem,
  ListResult,
  MatchItem,
  ReplayJob,
  ReplayJobDetail,
  ReplayParticipant,
  ReplayUploadResult,
  Tournament,
} from '../../api/types'
import { StateView } from '../../components/StateView'
import { createActionId } from '../../utils/action'

const MAX_FILE_SIZE = 100 * 1024 * 1024
const statusLabels: Record<ReplayJob['status'], string> = {
  uploaded: '待上传', queued: '待解析', parsing: '解析中', needs_review: '待审核', failed: '解析失败',
}
const statusColors: Record<ReplayJob['status'], string> = {
  uploaded: 'default', queued: 'gold', parsing: 'processing', needs_review: 'teal', failed: 'red',
}

function formatDuration(value: number | null) {
  if (value === null) return '—'
  const seconds = Math.round(value / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function metric(value: number | null) {
  return value === null ? '—' : value.toLocaleString('zh-CN')
}

function sideLabel(value: unknown) {
  if (String(value) === '100') return '蓝方'
  if (String(value) === '200') return '红方'
  return '—'
}

export function ReplaysPage() {
  const { message, modal } = App.useApp()
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [tournamentId, setTournamentId] = useState('')
  const [matches, setMatches] = useState<MatchItem[]>([])
  const [matchId, setMatchId] = useState('')
  const [jobs, setJobs] = useState<ReplayJob[]>([])
  const [games, setGames] = useState<GameItem[]>([])
  const [detail, setDetail] = useState<ReplayJobDetail | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [gameNumber, setGameNumber] = useState(1)
  const [homeSide, setHomeSide] = useState<'100' | '200'>('100')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [parsingId, setParsingId] = useState('')
  const [pendingJobId, setPendingJobId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const match = matches.find((item) => item.id === matchId) || null

  const loadTournaments = useCallback(async () => {
    try {
      const list = await callAdmin<ListResult<Tournament>>('listTournaments', { limit: 100 })
      setTournaments(list.items)
      setTournamentId((current) => current || list.items[0]?.id || '')
      if (!list.items.length) setLoading(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '赛事加载失败')
      setLoading(false)
    }
  }, [])

  const loadJobs = useCallback(async () => {
    if (!tournamentId) return
    const result = await callReplay<ListResult<ReplayJob>>('listReplayJobs', { tournamentId, limit: 100 })
    setJobs(result.items)
  }, [tournamentId])

  const loadGames = useCallback(async () => {
    if (!matchId) {
      setGames([])
      return
    }
    const result = await callReplay<ListResult<GameItem>>('listGames', { matchId })
    setGames(result.items)
  }, [matchId])

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadTournaments() }, 0)
    return () => window.clearTimeout(timer)
  }, [loadTournaments])

  useEffect(() => {
    if (!tournamentId) return
    const timer = window.setTimeout(() => {
      void (async () => {
        setLoading(true)
        setError(null)
        try {
          const result = await callAdmin<ListResult<MatchItem>>('listMatches', {
            tournamentId, publishStatus: 'published', limit: 100,
          })
          const available = result.items.filter((item) => item.status !== 'void')
          setMatches(available)
          setMatchId((current) => available.some((item) => item.id === current) ? current : available[0]?.id || '')
          await loadJobs()
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : '回放数据加载失败')
        } finally {
          setLoading(false)
        }
      })()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [tournamentId, loadJobs])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadGames().catch((reason) => setError(reason instanceof Error ? reason.message : '对局加载失败'))
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadGames])

  async function refresh() {
    setError(null)
    try {
      await Promise.all([loadJobs(), loadGames()])
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '刷新失败')
    }
  }

  async function openJob(jobId: string) {
    try {
      setDetail(await callReplay<ReplayJobDetail>('getReplayJob', { jobId }))
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '任务详情加载失败')
    }
  }

  function startParsing(jobId: string) {
    setParsingId(jobId)
    void callReplay<{ job: ReplayJob }>('parseReplay', { jobId })
      .then(async ({ job }) => {
        if (job.status === 'failed') message.error(job.errorMessage || '解析失败')
        else if (job.status === 'needs_review') message.success('解析完成，请审核参与者映射')
        await refresh()
        if (job.status === 'needs_review') await openJob(jobId)
      })
      .catch((reason) => {
        message.error(reason instanceof Error ? reason.message : '解析请求失败')
      })
      .finally(() => setParsingId(''))
  }

  async function upload() {
    if (!match || !file) {
      message.warning('请选择对阵和 ROFL 文件')
      return
    }
    if (!file.size || file.size > MAX_FILE_SIZE || !file.name.toLowerCase().endsWith('.rofl')) {
      message.warning('请选择非空且不超过 100 MiB 的 .rofl 文件')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const fileHash = await hashReplayFile(file)
      const existing = jobs.find((job) => job.status === 'uploaded'
        && job.matchId === match.id && job.gameNumber === gameNumber && job.homeSide === homeSide
        && job.fileName === file.name && job.declaredSize === file.size)
      const created = await callReplay<ReplayUploadResult>('createUpload', {
        jobId: pendingJobId || existing?.id || undefined,
        tournamentId,
        matchId: match.id,
        gameNumber,
        homeSide,
        fileName: file.name,
        fileHash,
        size: file.size,
        clientActionId: createActionId('replay-upload'),
      })
      setPendingJobId(created.job.id)
      if (created.duplicate) message.info('检测到相同文件，已复用原上传任务，未重复占用存储')
      if (created.uploadRequired) {
        const uploadedFileId = await uploadReplayFile(file, created)
        const finalized = await callReplay<{ job: ReplayJob }>('finalizeUpload', {
          jobId: created.job.id,
          fileId: uploadedFileId,
        })
        if (finalized.job.status === 'queued') startParsing(created.job.id)
        else await openJob(created.job.id)
      } else {
        if (['queued', 'failed'].includes(created.job.status)) startParsing(created.job.id)
        else await openJob(created.job.id)
      }
      setFile(null)
      setPendingJobId('')
      await refresh()
    } catch (reason) {
      const errorText = reason instanceof Error ? reason.message : '上传失败'
      setError(errorText)
      message.error(errorText)
    } finally {
      setBusy(false)
    }
  }

  function updateParticipant(rawIndex: number, patch: Partial<ReplayParticipant>) {
    setDetail((current) => current ? {
      ...current,
      job: {
        ...current.job,
        preview: current.job.preview ? {
          ...current.job.preview,
          participants: current.job.preview.participants.map((participant) => (
            participant.rawIndex === rawIndex ? { ...participant, ...patch } : participant
          )),
        } : undefined,
      },
    } : current)
  }

  async function saveMappings() {
    if (!detail) return
    const mappings: Array<
      { rawIndex: number; action: 'matched'; playerId: string }
      | { rawIndex: number; action: 'unlinked'; note: string }
    > = []
    for (const participant of detail.job.preview?.participants || []) {
      if (participant.mappingStatus === 'matched' && participant.playerId) {
        mappings.push({ rawIndex: participant.rawIndex, action: 'matched', playerId: participant.playerId })
      } else if (participant.mappingStatus === 'unlinked') {
        mappings.push({ rawIndex: participant.rawIndex, action: 'unlinked', note: participant.mappingNote })
      }
    }
    try {
      setDetail(await callReplay<ReplayJobDetail>('saveParticipantMappings', { jobId: detail.job.id, mappings }))
      message.success('参与者映射已保存')
    } catch (reason) {
      message.error(reason instanceof Error ? reason.message : '映射保存失败')
    }
  }

  function publish() {
    if (!detail) return
    const job = detail.job
    const existing = games.find((game) => game.gameNumber === job.gameNumber && game.publishStatus === 'published')
    const replacing = existing && existing.replayJobId !== job.id
    let replaceReason = ''
    modal.confirm({
      title: replacing ? '替换已发布对局' : '发布对局',
      content: (
        <div>
          <p>发布后将根据当前已发布对局重新计算系列赛局分，原始解析数值不可人工修改。</p>
          {replacing && <Input.TextArea rows={3} maxLength={200} placeholder="替换原因（必填）" onChange={(event) => { replaceReason = event.target.value }} />}
        </div>
      ),
      async onOk() {
        if (replacing && !replaceReason.trim()) {
          message.warning('请填写替换原因')
          return Promise.reject(new Error('replace-reason-required'))
        }
        try {
          await callReplay('publishGame', { jobId: job.id, replaceReason: replaceReason || undefined })
          message.success('对局已发布')
          setDetail(null)
          await refresh()
        } catch (reason) {
          message.error(reason instanceof Error ? reason.message : '发布失败')
          return Promise.reject(reason)
        }
      },
    })
  }

  function retract(game: GameItem) {
    let reason = ''
    modal.confirm({
      title: `撤回第 ${game.gameNumber} 局`,
      content: <Input.TextArea rows={3} maxLength={200} placeholder="撤回原因（必填）" onChange={(event) => { reason = event.target.value }} />,
      okButtonProps: { danger: true },
      async onOk() {
        if (!reason.trim()) {
          message.warning('请填写撤回原因')
          return Promise.reject(new Error('retract-reason-required'))
        }
        try {
          await callReplay('retractGame', { gameId: game.id, reason: reason.trim() })
          message.success('对局已撤回，局分和统计已重算')
          await refresh()
        } catch (reasonValue) {
          message.error(reasonValue instanceof Error ? reasonValue.message : '撤回失败')
          return Promise.reject(reasonValue)
        }
      },
    })
  }

  function forfeit() {
    if (!match) return
    let forfeitTeamId = match.homeTeamId
    let reason = ''
    modal.confirm({
      title: '登记弃权对局',
      content: (
        <Space direction="vertical" style={{ width: '100%' }}>
          <Select
            defaultValue={forfeitTeamId}
            onChange={(value) => { forfeitTeamId = value }}
            options={[{ value: match.homeTeamId, label: `${match.homeTeamName} 弃权` }, { value: match.awayTeamId, label: `${match.awayTeamName} 弃权` }]}
          />
          <Input.TextArea rows={3} maxLength={200} placeholder="弃权原因（必填）" onChange={(event) => { reason = event.target.value }} />
        </Space>
      ),
      okButtonProps: { danger: true },
      async onOk() {
        if (!reason.trim()) {
          message.warning('请填写弃权原因')
          return Promise.reject(new Error('forfeit-reason-required'))
        }
        try {
          await callReplay('markForfeit', { matchId: match.id, gameNumber, forfeitTeamId, reason: reason.trim() })
          message.success('弃权对局已发布，不生成个人出场或 KDA')
          await refresh()
        } catch (reasonValue) {
          message.error(reasonValue instanceof Error ? reasonValue.message : '弃权登记失败')
          return Promise.reject(reasonValue)
        }
      },
    })
  }

  function removeJob(job: ReplayJob) {
    modal.confirm({
      title: '删除回放任务及关联文件',
      content: `确定删除「${job.fileName}」吗？系统会删除任务记录及未被其他任务引用的原回放和解析文件，此操作不可恢复。`,
      okButtonProps: { danger: true },
      async onOk() {
        try {
          const result = await callReplay<{ storageFilesDeleted: number }>('deleteReplayJob', { jobId: job.id })
          message.success(`任务已删除，清理 ${result.storageFilesDeleted} 个存储文件`)
          if (detail?.job.id === job.id) setDetail(null)
          await refresh()
        } catch (reason) {
          message.error(reason instanceof Error ? reason.message : '删除失败')
          return Promise.reject(reason)
        }
      },
    })
  }

  const participantColumns: ColumnsType<ReplayParticipant> = [
    { title: '原始游戏 ID', dataIndex: 'rawGameId', width: 220, render: (value) => value || '缺失' },
    { title: '原始分边', dataIndex: 'side', width: 90, render: (value) => sideLabel(value) },
    { title: '英雄', dataIndex: 'champion', width: 140, render: (value) => <span title={value || ''}>{championName(value) || '—'}</span> },
    { title: 'K / D / A', width: 120, render: (_, row) => `${metric(row.kills)} / ${metric(row.deaths)} / ${metric(row.assists)}` },
    {
      title: '身份映射', width: 310,
      render: (_, row) => (
        <Select
          style={{ width: 290 }}
          showSearch
          optionFilterProp="label"
          placeholder="选择双方成员或标记无法关联"
          value={row.mappingStatus === 'matched' && row.playerId ? `matched:${row.playerId}` : row.mappingStatus === 'unlinked' ? 'unlinked' : undefined}
          onChange={(value: string) => {
            if (value === 'unlinked') updateParticipant(row.rawIndex, { mappingStatus: 'unlinked', playerId: null })
            else updateParticipant(row.rawIndex, { mappingStatus: 'matched', playerId: value.slice(8) })
          }}
          options={[
            ...detail?.members.map((member) => ({ value: `matched:${member.playerId}`, label: `${member.teamName} · ${member.profile.gameId}` })) || [],
            { value: 'unlinked', label: '无法关联（需备注）' },
          ]}
        />
      ),
    },
    {
      title: '无法关联备注', width: 220,
      render: (_, row) => row.mappingStatus === 'unlinked' ? (
        <Input value={row.mappingNote} maxLength={200} onChange={(event) => updateParticipant(row.rawIndex, { mappingNote: event.target.value })} placeholder="请说明原因" />
      ) : '—',
    },
  ]

  const jobColumns: ColumnsType<ReplayJob> = [
    { title: '文件', dataIndex: 'fileName', width: 240 },
    { title: '局号', dataIndex: 'gameNumber', width: 70 },
    { title: '状态', dataIndex: 'status', width: 110, render: (value) => <Tag color={statusColors[value as ReplayJob['status']]}>{statusLabels[value as ReplayJob['status']]}</Tag> },
    { title: '解析次数', dataIndex: 'attempts', width: 90 },
    { title: '错误', dataIndex: 'errorMessage', width: 220, render: (value) => value || '—' },
    {
      title: '操作', width: 280, render: (_, row) => (
        <Space>
          <Button size="small" onClick={() => openJob(row.id)}>查看/审核</Button>
          {row.status === 'failed' && <Button size="small" loading={parsingId === row.id} onClick={() => startParsing(row.id)}>重试解析</Button>}
          {(row.status === 'failed' || row.status === 'uploaded' || row.duplicateOfJobId) && <Button size="small" danger onClick={() => removeJob(row)}>删除</Button>}
        </Space>
      )
    },
  ]

  return (
    <div>
      <div className="panel" style={{ marginBottom: 16 }}>
        <Space wrap size={12}>
          <Select showSearch optionFilterProp="label" style={{ minWidth: 220 }} value={tournamentId || undefined} onChange={(value) => { setTournamentId(value); setPendingJobId('') }} options={tournaments.map((item) => ({ value: item.id, label: item.name }))} />
          <Select
            showSearch
            optionFilterProp="label"
            style={{ minWidth: 340 }} value={matchId || undefined} placeholder="选择已发布对阵" onChange={(value) => { setMatchId(value); setPendingJobId('') }}
            options={matches.map((item) => ({ value: item.id, label: `${item.round} · ${item.homeTeamName} vs ${item.awayTeamName}` }))}
          />
          <Button onClick={refresh}>刷新任务</Button>
        </Space>
      </div>
      <StateView loading={loading} error={error} onRetry={refresh}>
        <Card title="上传与登记" style={{ marginBottom: 16 }}>
          <Space wrap size={12}>
            <InputNumber min={1} max={match?.bestOf || 1} value={gameNumber} onChange={(value) => { setGameNumber(value || 1); setPendingJobId('') }} addonBefore="局号" />
            <span>本局蓝方是：</span>
            <Select
              aria-label="本局蓝方是哪支战队"
              style={{ minWidth: 220, maxWidth: 360 }}
              value={homeSide}
              onChange={(value) => { setHomeSide(value); setPendingJobId('') }}
              options={[
                { value: '100', label: match?.homeTeamName || '主队' },
                { value: '200', label: match?.awayTeamName || '客队' },
              ]}
            />
            <Upload
              accept=".rofl"
              maxCount={1}
              fileList={file ? [{ uid: 'selected', name: file.name, size: file.size }] : []}
              beforeUpload={(selected) => { setFile(selected); setPendingJobId(''); return false }}
              onRemove={() => { setFile(null); return true }}
            >
              <Button icon={<UploadOutlined />}>选择 ROFL</Button>
            </Upload>
            <Button type="primary" disabled={!match || !file} loading={busy} onClick={upload}>上传并解析</Button>
            <Button danger disabled={!match} onClick={forfeit}>登记弃权</Button>
          </Space>
          <p className="muted">请选择蓝方所属战队，系统据此计算胜负和团队数据。浏览器先计算 SHA-256 并按 fileHash 去重，服务端会再次校验。单文件不超过 100 MiB；解析在独立 worker 中执行，页面可继续操作。</p>
          {parsingId && <Alert type="info" showIcon message="解析任务正在执行，可点击“刷新任务”查看最新状态。" />}
        </Card>

        <Card title="当前对阵对局" style={{ marginBottom: 16 }}>
          <Table
            rowKey="id"
            dataSource={games}
            pagination={false}
            columns={[
              { title: '局号', dataIndex: 'gameNumber', width: 70 },
              { title: '来源', dataIndex: 'sourceType', width: 90, render: (value) => value === 'forfeit' ? '弃权' : '回放' },
              { title: '胜方', dataIndex: 'winnerTeamId', render: (value) => (value === match?.homeTeamId ? match?.homeTeamName : match?.awayTeamName) || '—' },
              { title: '时长', dataIndex: 'durationMs', width: 100, render: formatDuration },
              { title: '版本', dataIndex: 'version', width: 70 },
              { title: '状态', dataIndex: 'publishStatus', width: 100, render: (value) => value === 'published' ? '已发布' : value === 'retracted' ? '已撤回' : '草稿' },
              { title: '操作', width: 100, render: (_, row) => row.publishStatus === 'published' && <Button danger size="small" icon={<RollbackOutlined />} onClick={() => retract(row)}>撤回</Button> },
            ]}
          />
        </Card>
        <Card title="回放任务">
          <Table rowKey="id" columns={jobColumns} dataSource={jobs} pagination={false} scroll={{ x: 1000 }} />
        </Card>
      </StateView>

      <Modal
        title={detail ? `回放审核 · 第 ${detail.job.gameNumber} 局` : '回放审核'}
        open={Boolean(detail)}
        onCancel={() => setDetail(null)}
        width={1180}
        footer={detail ? [
          <Button key="save" onClick={saveMappings} disabled={detail.job.status !== 'needs_review'}>保存映射</Button>,
          <Button key="publish" type="primary" icon={<CheckOutlined />} onClick={publish} disabled={detail.job.status !== 'needs_review'}>发布对局</Button>,
        ] : null}
      >
        {detail?.job.status === 'failed' && <Alert type="error" showIcon message={detail.job.errorCode || '解析失败'} description={detail.job.errorMessage} />}
        {detail?.job.preview && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <div>
              游戏版本 <Tag>{detail.job.preview.gameVersion}</Tag>
              时长 <Tag>{formatDuration(detail.job.preview.durationMs)}</Tag>
              原始获胜方 <Tag color="teal">{sideLabel(detail.job.preview.winningSide)}</Tag>
              原始结果 <Tag>{detail.job.rawResultAvailable ? '已私有保存' : '未保存'}</Tag>
            </div>
            {detail.job.preview.warnings.length > 0 && (
              <Alert type="warning" showIcon message="部分字段缺失或无效，将按 null 处理" description={detail.job.preview.warnings.join('；')} />
            )}
            <Table rowKey="rawIndex" columns={participantColumns} dataSource={detail.job.preview.participants} pagination={false} scroll={{ x: 1080 }} />
          </Space>
        )}
      </Modal>
    </div>
  )
}
