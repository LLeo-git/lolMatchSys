import { useEffect, useMemo, useState } from 'react'
import { Alert, App, Descriptions, Form, Input, Modal, Select } from 'antd'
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
  positionTag,
  type Position
} from './candidates'
import { usePlayerCandidates } from './usePlayerCandidates'

interface RegistrationCreateModalProps {
  tournament: RegistrationCenter['tournament']
  positionCounts: RegistrationCenter['positionCounts']
  onCancel: () => void
  onSaved: () => void
}

export function RegistrationCreateModal({ tournament, positionCounts, onCancel, onSaved }: RegistrationCreateModalProps) {
  const { message } = App.useApp()
  const { items, loading, loadingMore, error, hasMore, search, loadMore } = usePlayerCandidates(tournament.id)
  const [keyword, setKeyword] = useState('')
  const [selected, setSelected] = useState<RegistrationCandidateItem | null>(null)
  const [position, setPosition] = useState<Position | ''>('')
  const [willingSubstitute, setWillingSubstitute] = useState(false)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => { void search(keyword) }, 250)
    return () => window.clearTimeout(timer)
  }, [keyword, search])

  const used = (value: Position) => positionCounts[value] || 0
  const capacity = (value: Position) => tournament.slots[value] || 0

  const options = useMemo(() => {
    const list = selected && !items.some((item) => item.player.id === selected.player.id)
      ? [selected, ...items]
      : items
    return list.map((item) => ({
      value: item.player.id,
      label: candidateOptionLabel(item),
      disabled: candidateDisabled(item)
    }))
  }, [items, selected])

  const positionOptions = selected
    ? positionPreference(selected.player).map((value) => {
      const occupied = used(value)
      const total = capacity(value)
      const tag = positionTag(selected.player, value)
      return {
        value,
        label: `${positionLabels[value]}${tag ? `（${tag}）` : ''} ${occupied}/${total}`,
        disabled: occupied >= total
      }
    })
    : []
  const allPositionsFull = positionOptions.length > 0 && positionOptions.every((option) => option.disabled)
  const selectedState = selected ? candidateState(selected) : null
  const alreadyActive = selectedState === 'active'

  function handleSelect(playerId: string) {
    const item = items.find((candidate) => candidate.player.id === playerId) || null
    setSelected(item)
    setSubmitError(null)
    if (!item) {
      setPosition('')
      return
    }
    setPosition(firstAvailablePosition(positionPreference(item.player), used, capacity))
    setWillingSubstitute(item.registration?.willingSubstitute ?? false)
  }

  async function save() {
    if (!selected || !position || alreadyActive) return
    setSaving(true)
    setSubmitError(null)
    try {
      const result = await callAdmin<RegistrationCreateResult>('createRegistration', {
        tournamentId: tournament.id,
        playerId: selected.player.id,
        position,
        willingSubstitute,
        reason: reason.trim() || undefined
      })
      if (result.duplicate) {
        message.info('该选手已有有效报名，未重复占用名额')
      } else {
        message.success(`${result.restored ? '已恢复报名' : '代报名成功'}，回执编号：${result.registration.receiptNo}`)
      }
      onSaved()
      onCancel()
    } catch (reasonValue) {
      setSubmitError(reasonValue instanceof Error ? reasonValue.message : '代报名失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={`管理员代报名 · ${tournament.name}`}
      open
      onCancel={onCancel}
      onOk={save}
      okText="确认代报名"
      confirmLoading={saving}
      okButtonProps={{ disabled: !selected || alreadyActive || !position || saving }}
      cancelButtonProps={{ disabled: saving }}
      closable={!saving}
      maskClosable={!saving}
      keyboard={!saving}
      width={640}
    >
      {(submitError || error) && (
        <Alert style={{ marginBottom: 16 }} type="error" showIcon message={submitError || error} />
      )}
      <Form layout="vertical">
        <Form.Item label="检索选手（昵称或游戏 ID，支持部分匹配）" required>
          <Select
            style={{ width: '100%' }}
            showSearch
            filterOption={false}
            loading={loading || loadingMore}
            value={selected?.player.id}
            placeholder="输入昵称或游戏 ID 检索后选择"
            onSearch={setKeyword}
            onChange={handleSelect}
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
        {selected && (
          <>
            <Descriptions
              column={1}
              size="small"
              bordered
              style={{ marginBottom: 16 }}
              items={[
                { key: 'nickname', label: '昵称', children: selected.player.nickname },
                { key: 'gameId', label: '游戏 ID', children: selected.player.gameId || '未绑定' },
                {
                  key: 'positions',
                  label: '主 / 副位置',
                  children: `${positionLabels[selected.player.primaryPosition as Position] || '未设置'} / ${positionLabels[selected.player.secondaryPosition as Position] || '未设置'}`
                },
                { key: 'rank', label: '当前段位', children: selected.player.currentRankLabel }
              ]}
            />
            {alreadyActive && (
              <Alert
                style={{ marginBottom: 16 }}
                type="warning"
                showIcon
                message="该选手已有本届有效报名"
                description={`报名位置：${positionLabels[selected.registration?.position as Position] || '—'}；回执编号：${selected.registration?.receiptNo || '—'}`}
              />
            )}
            {selectedState === 'withdrawn' && (
              <Alert
                style={{ marginBottom: 16 }}
                type="info"
                showIcon
                message="将恢复该选手已撤回的历史报名"
                description="确认后会生成新回执、清空原撤回信息，并重新占用所选位置的一个名额。"
              />
            )}
            {selectedState === 'blocked' && (
              <Alert
                style={{ marginBottom: 16 }}
                type="error"
                showIcon
                message={`该选手当前不能代报名：${selected.blockedReason}`}
                description="请先在“用户名单”修正资料，或等待选手重新登录。"
              />
            )}
            {!alreadyActive && selectedState !== 'blocked' && (
              <>
                {allPositionsFull && (
                  <Alert
                    style={{ marginBottom: 16 }}
                    type="warning"
                    showIcon
                    message="五个位置名额均已满员"
                    description="请先在报名名单中代撤回其他选手，或在赛事编辑里调大队伍数量后再代报名。"
                  />
                )}
                <Form.Item label="本届报名位置（五个位置均可报名，主/副位置仅作默认与标注）" required>
                  <Select
                    value={position || undefined}
                    placeholder="请选择报名位置"
                    options={positionOptions}
                    disabled={saving}
                    onChange={setPosition}
                  />
                </Form.Item>
                <Form.Item label="愿意替补" required>
                  <Select
                    value={willingSubstitute}
                    disabled={saving}
                    onChange={setWillingSubstitute}
                    options={[{ value: true, label: '是' }, { value: false, label: '否' }]}
                  />
                </Form.Item>
                <Form.Item label="代报名原因（选填，写入管理审计）">
                  <Input.TextArea
                    rows={3}
                    maxLength={200}
                    value={reason}
                    disabled={saving}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </Form.Item>
              </>
            )}
          </>
        )}
      </Form>
      <p className="muted">仅创建或恢复本届报名，不修改选手个人主档；提交时会再次校验报名状态、位置规则和名额。</p>
    </Modal>
  )
}
