import { useState } from 'react'
import { App, Alert, Form, Input, Modal, Select } from 'antd'
import { callAdmin } from '../../api/admin'
import type { RegistrationItem } from '../../api/types'

const positionOptions = [
  { value: 'top', label: '上路' },
  { value: 'jungle', label: '打野' },
  { value: 'mid', label: '中路' },
  { value: 'bot', label: '下路' },
  { value: 'support', label: '辅助' },
]

interface RegistrationEditModalProps {
  item: RegistrationItem
  onCancel: () => void
  onSaved: () => void
}

export function RegistrationEditModal({ item, onCancel, onSaved }: RegistrationEditModalProps) {
  const { message } = App.useApp()
  const [position, setPosition] = useState(item.position)
  const [willingSubstitute, setWillingSubstitute] = useState(item.willingSubstitute)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setSaving(true)
    setError(null)
    try {
      await callAdmin('updateRegistration', {
        registrationId: item.id,
        position,
        willingSubstitute,
        reason: reason.trim() || undefined,
      })
      message.success('本届报名已调整，名额已同步')
      onSaved()
      onCancel()
    } catch (reasonValue) {
      setError(reasonValue instanceof Error ? reasonValue.message : '报名调整失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal title="调整本届报名" open onCancel={onCancel} onOk={save} okText="保存调整" confirmLoading={saving}>
      {error && <Alert style={{ marginBottom: 16 }} type="error" showIcon message={error} />}
      <Form layout="vertical">
        <Form.Item label="选手（个人主档不在此修改）">
          <Input value={`${item.profile.displayGameId} · ${item.profile.nickname}`} disabled />
        </Form.Item>
        <Form.Item label="本届报名位置">
          <Select value={position} options={positionOptions} onChange={setPosition} />
        </Form.Item>
        <Form.Item label="愿意替补">
          <Select
            value={willingSubstitute}
            onChange={setWillingSubstitute}
            options={[{ value: true, label: '是' }, { value: false, label: '否' }]}
          />
        </Form.Item>
        <Form.Item label="调整原因（选填，写入管理审计）">
          <Input.TextArea rows={3} maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Form.Item>
        <p className="muted">仅修改本届报名，不修改玩家个人主档。已入队的选手需先处理阵容；目标位置满员时不会调整或扣减原名额。</p>
      </Form>
    </Modal>
  )
}
