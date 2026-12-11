import { useEffect, useState } from 'react'
import { App, Alert, Button, Form, Input, InputNumber, Modal, Select, Spin } from 'antd'
import { callAdmin } from '../api/admin'
import type { AdminPlayerProfile, RankValue } from '../api/types'

const positionOptions = [
  { value: '', label: '暂不设置' },
  { value: 'top', label: '上路' },
  { value: 'jungle', label: '打野' },
  { value: 'mid', label: '中路' },
  { value: 'bot', label: '下路' },
  { value: 'support', label: '辅助' },
]
const tierOptions = [
  { value: '', label: '暂不设置', hasDivisions: false },
  { value: 'iron', label: '坚韧黑铁', hasDivisions: true },
  { value: 'bronze', label: '英勇黄铜', hasDivisions: true },
  { value: 'silver', label: '不屈白银', hasDivisions: true },
  { value: 'gold', label: '荣耀黄金', hasDivisions: true },
  { value: 'platinum', label: '华贵铂金', hasDivisions: true },
  { value: 'emerald', label: '流光翡翠', hasDivisions: true },
  { value: 'diamond', label: '璀璨钻石', hasDivisions: true },
  { value: 'master', label: '超凡大师', hasDivisions: false },
  { value: 'grandmaster', label: '傲世宗师', hasDivisions: false },
  { value: 'challenger', label: '最强王者', hasDivisions: false },
]
const divisionOptions = [
  { value: 'IV', label: 'Ⅳ' },
  { value: 'III', label: 'Ⅲ' },
  { value: 'II', label: 'Ⅱ' },
  { value: 'I', label: 'Ⅰ' },
]

interface RankFieldsProps {
  label: string
  value: RankValue | null
  onChange: (value: RankValue | null) => void
}

function RankFields({ label, value, onChange }: RankFieldsProps) {
  const hasDivisions = tierOptions.find((item) => item.value === value?.tier)?.hasDivisions
  return (
    <Form.Item label={label} style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Select
          style={{ minWidth: 200 }}
          value={value?.tier || ''}
          options={tierOptions}
          onChange={(tier) => {
            const option = tierOptions.find((item) => item.value === tier)
            if (!option?.value) return onChange(null)
            onChange(option.hasDivisions
              ? { tier, division: value?.division || 'IV', lp: null }
              : { tier, division: null, lp: value?.lp ?? 0 })
          }}
        />
        {hasDivisions && value && (
          <Select
            style={{ width: 110 }}
            value={value.division || 'IV'}
            options={divisionOptions}
            onChange={(division) => onChange({ ...value, division, lp: null })}
          />
        )}
        {value && !hasDivisions && (
          <InputNumber
            min={0}
            max={1000000}
            precision={0}
            addonAfter="LP"
            value={value.lp ?? 0}
            onChange={(lp) => onChange({ ...value, lp: lp ?? 0 })}
          />
        )}
      </div>
    </Form.Item>
  )
}

interface PlayerProfileModalProps {
  playerId: string | null
  open: boolean
  onCancel: () => void
  onSaved: () => void
}

export function PlayerProfileModal({ playerId, open, onCancel, onSaved }: PlayerProfileModalProps) {
  const { message } = App.useApp()
  const [profile, setProfile] = useState<AdminPlayerProfile | null>(null)
  const [reason, setReason] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (!open || !playerId) return
    let active = true
    const timer = window.setTimeout(() => {
      setLoading(true)
      setError(null)
      setProfile(null)
      setReason('')
      void callAdmin<AdminPlayerProfile>('getPlayer', { playerId })
        .then((result) => { if (active) setProfile(result) })
        .catch((reasonValue) => { if (active) setError(reasonValue instanceof Error ? reasonValue.message : '资料加载失败') })
        .finally(() => { if (active) setLoading(false) })
    }, 0)
    return () => { active = false; window.clearTimeout(timer) }
  }, [open, playerId, reloadKey])

  function patchProfile(patch: Partial<AdminPlayerProfile>) {
    setProfile((current) => current ? { ...current, ...patch } : current)
  }

  async function save() {
    if (!profile) return
    setSaving(true)
    setError(null)
    try {
      await callAdmin('updatePlayer', {
        playerId: profile.id,
        input: {
          gameId: profile.gameId,
          primaryPosition: profile.primaryPosition,
          secondaryPosition: profile.secondaryPosition,
          currentRank: profile.currentRank,
          highestRank: profile.highestRank,
        },
        reason: reason.trim() || undefined,
      })
      message.success('选手资料已修正')
      onSaved()
      onCancel()
    } catch (reasonValue) {
      setError(reasonValue instanceof Error ? reasonValue.message : '资料保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title="修正选手资料"
      open={open}
      onCancel={onCancel}
      onOk={save}
      okText="保存修正"
      confirmLoading={saving}
      okButtonProps={{ disabled: loading || !profile }}
      width={680}
    >
      {loading && <div className="state-view"><Spin /></div>}
      {error && <Alert style={{ marginBottom: 16 }} type="error" showIcon message={error} action={<Button size="small" onClick={() => setReloadKey((value) => value + 1)}>重新加载</Button>} />}
      {profile && (
        <Form layout="vertical">
          <Form.Item label="昵称（本功能不修改）" style={{ marginBottom: 12 }}>
            <Input value={profile.nickname} disabled />
          </Form.Item>
          <Form.Item label="游戏 ID" style={{ marginBottom: 12 }}>
            <Input value={profile.gameId} maxLength={22} placeholder="游戏名#编号" onChange={(event) => patchProfile({ gameId: event.target.value })} />
          </Form.Item>
          <Form.Item label="主位置" style={{ marginBottom: 12 }}>
            <Select value={profile.primaryPosition || ''} options={positionOptions} onChange={(value) => patchProfile({ primaryPosition: value || null })} />
          </Form.Item>
          <Form.Item label="副位置" style={{ marginBottom: 12 }}>
            <Select value={profile.secondaryPosition || ''} options={positionOptions} onChange={(value) => patchProfile({ secondaryPosition: value || null })} />
          </Form.Item>
          <RankFields label="当前段位" value={profile.currentRank} onChange={(value) => patchProfile({ currentRank: value })} />
          <RankFields label="历史最高段位" value={profile.highestRank} onChange={(value) => patchProfile({ highestRank: value })} />
          <Form.Item label="修正原因（选填，写入管理审计）" style={{ marginBottom: 12 }}>
            <Input.TextArea rows={3} maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
          </Form.Item>
          <p className="muted">仅修改当前资料，历史报名、阵容和出场快照保持不变；此操作不会代替选手登录。</p>
        </Form>
      )}
    </Modal>
  )
}
