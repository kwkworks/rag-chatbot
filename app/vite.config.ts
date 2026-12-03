import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// GitHub Pages 주소가 https://<계정>.github.io/rag-chatbot/ 이므로 빌드할 때만 base 를 저장소명으로 둔다.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/rag-chatbot/' : '/',
  plugins: [react()],
}))
