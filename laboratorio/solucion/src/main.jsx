import { createRoot } from 'react-dom/client'
import { App, LimiteDeError } from './App.jsx'
import './estilos.css'

createRoot(document.getElementById('root')).render(<LimiteDeError><App /></LimiteDeError>)
