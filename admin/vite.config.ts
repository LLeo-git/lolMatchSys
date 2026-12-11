import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'cloudbase-auth', test: /node_modules[\\/]@cloudbase[\\/]js-sdk[\\/]auth[\\/]/ },
            { name: 'cloudbase', test: /node_modules[\\/]@cloudbase[\\/]/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/ },
            { name: 'icons', test: /node_modules[\\/]@ant-design[\\/]icons[\\/]/ },
            { name: 'antd-form', test: /node_modules[\\/]antd[\\/]es[\\/]form[\\/]/ },
            { name: 'antd-table', test: /node_modules[\\/]antd[\\/]es[\\/]table[\\/]/ },
            { name: 'antd-menu', test: /node_modules[\\/]antd[\\/]es[\\/]menu[\\/]/ },
            { name: 'antd-layout', test: /node_modules[\\/]antd[\\/]es[\\/]layout[\\/]/ },
            { name: 'antd', test: /node_modules[\\/]antd[\\/]/ },
            { name: 'rc-components', test: /node_modules[\\/]rc-[^\\/]+[\\/]/ },
            { name: 'vendor', test: /node_modules/ },
          ],
        },
      },
    },
  },
})
