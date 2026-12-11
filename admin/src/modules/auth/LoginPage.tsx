import { Alert, Button, Card, Form, Input } from 'antd'
import { LockOutlined, UserOutlined } from '@ant-design/icons'
import { Navigate, useNavigate } from 'react-router-dom'
import { useState } from 'react'
import { useAuth } from '../../auth/useAuth'

interface LoginValues {
  username: string
  password: string
}

export function LoginPage() {
  const { profile, login, accessError } = useAuth()
  const navigate = useNavigate()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (profile) return <Navigate to="/" replace />

  async function handleSubmit(values: LoginValues) {
    setSubmitting(true)
    setError(null)
    try {
      await login(values.username, values.password)
      navigate('/', { replace: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '登录失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="login-page">
      <Card className="login-card" bordered={false}>
        <h1>社区赛事管理</h1>
        <p>仅限已授权的赛事管理员登录</p>
        {(error || accessError) && <Alert type="error" showIcon message={error || accessError} style={{ marginBottom: 20 }} />}
        <Form<LoginValues> layout="vertical" onFinish={handleSubmit} initialValues={{ username: 'esports_admin' }}>
          <Form.Item name="username" label="管理员账号" rules={[{ required: true, message: '请输入管理员账号' }]}>
            <Input prefix={<UserOutlined />} autoComplete="username" type="text" />
          </Form.Item>
          <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
            <Input.Password prefix={<LockOutlined />} autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={submitting}>登录</Button>
        </Form>
      </Card>
    </main>
  )
}
