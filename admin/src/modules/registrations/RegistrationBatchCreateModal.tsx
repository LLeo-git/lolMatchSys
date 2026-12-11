import { useEffect, useMemo, useState } from 'react'
import { Alert, App, Button, Form, Input, Modal, Select, Space, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { callAdmin } from '../../api/admin'
import type {
  RegistrationCandidateItem,
  RegistrationCenter,
  RegistrationCreateResult
} from '../../api/types'
import {
  candidateDisabled,
  candidateOptionLabel,
  candidateState,
  firstAvailablePosition,
  positionLabels,
  positionPreference,
  positionSummary,
  positionTag,
  type Position
} from './candidates'
import { usePlayerCandidates } from './usePlayerCandidates'

type RowResult = { state: 'success' | 'restored' | 'duplicate' | 'failed'; text: string }

interface BatchRow {
  key: string
  item: RegistrationCandidateItem
  position: Position | ''
  willingSubstitute: boolean
  result: RowResult | null
}

interface RegistrationBatchCreateModalProps {
  tournament: RegistrationCenter['tournament']
  positionCounts: RegistrationCenter['positionCounts']
  onCancel: () => void
  onSaved: () => void
}

const resultColors: Record<RowResult['state'], string> = {
  success: 'green',
  restored: 'blue',
  duplicate: 'default',
  failed: 'red'
}

const resultLabels: Record<RowResult['state'], string> = {
  success: '成功',
  restored: '已恢复',
  duplicate: '重复',
  failed: '失败'
}

export function RegistrationBatchCreateModal({
  tournament,
  positionCounts,
  onCancel,
  onSaved
}: RegistrationBatchCreateModalProps) {
  const { message } = App.useApp()
  const { items, loading, loadingMore, error, hasMore, search, loadMore } = usePlayerCandidates(tournament.id)
  const [keyword, setKeyword] = useState('')
  const [rows, setRows] = useState<BatchRow[]>([])
  const [defaultSubstitute, setDefaultSubstitute] = useState(false)
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => { void search(keyword) }, 250)
    return () => window.clearTimeout(timer)
  }, [keyword, search])

  const capacity = (value: Position) => tournament.slots[value] || 0
  const baseUsed = (value: Position) => positionCounts[value] || 0

  const assignedCounts = useMemo(() => {
    const counts: Record<Position, number> = { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 }
    for (const row of rows) if (row.position) counts[row.position] += 1
    return counts
  }, [rows])

  const used = (value: Position) => baseUsed(value) + assignedCounts[value]

  const options = useMemo(() => items.map((item) => ({
    value: item.player.id,
    label: candidateOptionLabel(item),
    disabled: candidateDisabled(item)
  })), [items])

  function applyDefaultPositions(next: BatchRow[]): BatchRow[] {
    const assigned: Record<Position, number> = { top: 0, jungle: 0, mid: 0, bot: 0, support: 0 }
    for (const row of next) if (row.position) assigned[row.position] += 1
    return next.map((row) => {
      if (row.position) return row
      const picked = firstAvailablePosition(
        positionPreference(row.item.player),
        (value) => baseUsed(value) + assigned[value],
        capacity
      )
      if (picked) assigned[picked] += 1
      return { ...row, position: picked }
    })
  }

  function handleSelectChange(nextIds: string[]) {
    const existing = new Map(rows.map((row) => [row.key, row]))
    const next: BatchRow[] = []
    for (const id of nextIds) {
      const kept = existing.get(id)
      if (kept) {
        next.push(kept)
        continue
      }
      const item = items.find((candidate) => candidate.player.id === id)
      if (!item) continue
      next.push({
        key: id,
        item,
        position: '',
        willingSubstitute: item.registration?.willingSubstitute ?? defaultSubstitute,
        result: null
      })
    }
    setRows(applyDefaultPositions(next))
    setSubmitError(null)
  }

  function updateRow(key: string, patch: Partial<BatchRow>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }

  function removeRow(key: string) {
    setRows((current) => current.filter((row) => row.key !== key))
  }

  function applySubstituteToAll(value: boolean) {
    setDefaultSubstitute(value)
    setRows((current) => current.map((row) => (
      row.result && row.result.state !== 'failed' ? row : { ...row, willingSubstitute: value }
    )))
  }

  function resetAll() {
    setRows([])
    setReason('')
    setProgress(null)
    setSubmitError(null)
  }

  const pendingRows = rows.filter((row) => !row.result || row.result.state === 'failed')
  const missingPosition = rows.filter((row) => !row.position)

  async function submit() {
    if (!rows.length) {
      message.warning('请先选择需要代报名的选手')
      return
    }
    if (missingPosition.length) {
      message.warning(`请为 ${missingPosition.length} 位选手选择报名位置`)
      return
    }
    const targets = rows.filter((row) => !row.result || row.result.state === 'failed')
    if (!targets.length) {
      message.info('没有需要提交的选手')
      return
    }
    setSubmitting(true)
    setSubmitError(null)
    setProgress({ done: 0, total: targets.length })
    const working = rows.map((row) => ({ ...row }))
    const targetKeys = new Set(targets.map((row) => row.key))
    const summary = { success: 0, restored: 0, duplicate: 0, failed: 0 }
    let done = 0
    for (const row of working) {
      if (!targetKeys.has(row.key)) continue
      if (!row.position) continue
      try {
        const result = await callAdmin<RegistrationCreateResult>('createRegistration', {
          tournamentId: tournament.id,
          playerId: row.key,
          position: row.position,
          willingSubstitute: row.willingSubstitute,
          reason: reason.trim() || undefined
        })
        if (result.duplicate) {
          summary.duplicate += 1
          row.result = { state: 'duplicate', text: '已有有效报名，未重复占用名额' }
        } else if (result.restored) {
          summary.restored += 1
          row.result = { state: 'restored', text: `已恢复报名，回执 ${result.registration.receiptNo}` }
        } else {
          summary.success += 1
          row.result = { state: 'success', text: `代报名成功，回执 ${result.registration.receiptNo}` }
        }
      } catch (reasonValue) {
        summary.failed += 1
        row.result = {
          state: 'failed',
          text: reasonValue instanceof Error ? reasonValue.message : '代报名失败'
        }
      }
      done += 1
      setRows([...working])
      setProgress({ done, total: targets.length })
    }
    setSubmitting(false)
    onSaved()
    const failedText = summary.failed ? `，失败 ${summary.failed}` : ''
    if (summary.failed) {
      message.warning(`提交完成：成功 ${summary.success}，恢复 ${summary.restored}，重复 ${summary.duplicate}${failedText}`)
    } else {
      message.success(`提交完成：成功 ${summary.success}，恢复 ${summary.restored}，重复 ${summary.duplicate}`)
    }
  }

  const columns: ColumnsType<BatchRow> = [
    {
      title: '选手',
      width: 260,
      render: (_, row) => (
        <div>
          <div>{row.item.player.gameId || '未绑定游戏 ID'} · {row.item.player.nickname}</div>
          <div className="muted">
            {row.item.player.currentRankLabel}
            {candidateState(row.item) === 'withdrawn' ? ' · 已撤回，将恢复报名' : ''}
          </div>
        </div>
      )
    },
    {
      title: '主 / 副位置',
      width: 150,
      render: (_, row) => positionSummary(row.item.player)
    },
    {
      title: '报名位置',
      width: 190,
      render: (_, row) => (
        <Select
          style={{ width: 170 }}
          size="small"
          value={row.position || undefined}
          placeholder="选择位置"
          disabled={submitting || Boolean(row.result && row.result.state !== 'failed')}
          onChange={(value: Position) => updateRow(row.key, { position: value, result: null })}
          options={positionPreference(row.item.player).map((value) => {
            const tag = positionTag(row.item.player, value)
            return {
              value,
              label: `${positionLabels[value]}${tag ? `（${tag}）` : ''} ${used(value)}/${capacity(value)}`,
              disabled: row.position !== value && used(value) >= capacity(value)
            }
          })}
        />
      )
    },
    {
      title: '愿意替补',
      width: 110,
      render: (_, row) => (
        <Select
          style={{ width: 90 }}
          size="small"
          value={row.willingSubstitute}
          disabled={submitting || Boolean(row.result && row.result.state !== 'failed')}
          onChange={(value: boolean) => updateRow(row.key, { willingSubstitute: value, result: null })}
          options={[{ value: true, label: '是' }, { value: false, label: '否' }]}
        />
      )
    },
    {
      title: '结果',
      width: 220,
      render: (_, row) => (row.result
        ? (
          <Space size={4} wrap>
            <Tag color={resultColors[row.result.state]}>{resultLabels[row.result.state]}</Tag>
            <span>{row.result.text}</span>
          </Space>
        )
        : <span className="muted">待提交</span>)
    },
    {
      title: '操作',
      width: 80,
      render: (_, row) => (
        <Button size="small" danger disabled={submitting} onClick={() => removeRow(row.key)}>移除</Button>
      )
    }
  ]

  const submittedCount = rows.filter((row) => row.result && row.result.state !== 'failed').length

  return (
    <Modal
      title={`批量代报名 · ${tournament.name}`}
      open
      onCancel={onCancel}
      onOk={submit}
      okText={`确认代报名（${pendingRows.length} 人）`}
      confirmLoading={submitting}
      okButtonProps={{ disabled: submitting || !pendingRows.length || Boolean(missingPosition.length) }}
      cancelButtonProps={{ disabled: submitting }}
      closable={!submitting}
      maskClosable={!submitting}
      keyboard={!submitting}
      width={1080}
    >
      {(submitError || error) && (
        <Alert style={{ marginBottom: 16 }} type="error" showIcon message={submitError || error} />
      )}
      {submitting && progress && (
        <Alert
          style={{ marginBottom: 16 }}
          type="info"
          showIcon
          message={`正在逐条提交：${progress.done} / ${progress.total}，请勿关闭窗口`}
        />
      )}
      <Form layout="vertical">
        <Form.Item label="检索并选择选手（可多选）" required>
          <Select
            mode="multiple"
            style={{ width: '100%' }}
            showSearch
            filterOption={false}
            loading={loading || loadingMore}
            value={rows.map((row) => row.key)}
            placeholder="输入昵称或游戏 ID 检索后勾选"
            onSearch={setKeyword}
            onChange={handleSelectChange}
            onPopupScroll={(event) => {
              const target = event.currentTarget
              if (hasMore && !loadingMore && target.scrollTop + target.clientHeight >= target.scrollHeight - 24) {
                void loadMore()
              }
            }}
            notFoundContent={loading ? '加载中…' : '没有匹配的选手'}
            options={options}
          />
          {hasMore && <div className="muted" style={{ marginTop: 4 }}>还有更多匹配选手，下拉到底继续加载。</div>}
          {loadingMore && <div className="muted" style={{ marginTop: 4 }}>正在加载更多选手…</div>}
        </Form.Item>
        <Space wrap size={12} style={{ marginBottom: 12 }}>
          <span>统一设置愿意替补</span>
          <Select
            style={{ width: 120 }}
            value={defaultSubstitute}
            disabled={submitting}
            onChange={applySubstituteToAll}
            options={[{ value: true, label: '全部是' }, { value: false, label: '全部否' }]}
          />
          <span className="muted">已选 {rows.length} 人，已提交 {submittedCount} 人</span>
          <Button size="small" disabled={submitting || !rows.length} onClick={resetAll}>清空重选</Button>
        </Space>
        <Table
          rowKey="key"
          size="small"
          columns={columns}
          dataSource={rows}
          pagination={false}
          scroll={{ x: 980, y: 320 }}
          locale={{ emptyText: '尚未选择选手' }}
        />
        <Form.Item label="代报名原因（选填，写入管理审计，对本次全部选手生效）" style={{ marginTop: 16 }}>
          <Input.TextArea
            rows={2}
            maxLength={200}
            value={reason}
            disabled={submitting}
            onChange={(event) => setReason(event.target.value)}
          />
        </Form.Item>
      </Form>
      <p className="muted">
        逐条提交，每条都会再次校验报名状态、位置规则和名额；已报名选手不会重复占用名额。位置下拉中的“已用/名额”会随本批选择实时变化。
      </p>
    </Modal>
  )
}
