const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());

// ========== БАЗА ДАННЫХ В ПАМЯТИ ==========
const users = new Map();
const messages = [];
const codes = new Map();
const connections = new Map();

// ========== ТЕСТОВЫЙ МАРШРУТ ==========
app.get('/', (req, res) => {
  res.json({ 
    status: 'Сервер работает!',
    users: users.size,
    messages: messages.length
  });
});

// ========== ГЕНЕРАЦИЯ КОДА ==========
function generateCode() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

// ========== РЕГИСТРАЦИЯ ==========
app.post('/api/register', (req, res) => {
  const { phone } = req.body;
  
  console.log('📱 Регистрация:', phone);
  
  // Генерируем код
  const code = generateCode();
  codes.set(phone, code);
  
  // Удаляем код через 5 минут
  setTimeout(() => codes.delete(phone), 5 * 60 * 1000);
  
  console.log(`🔑 Код для ${phone}: ${code}`);
  
  res.json({ 
    success: true,
    code: code // В реальном приложении код отправляется по SMS
  });
});

app.post('/api/verify', (req, res) => {
  const { phone, code, username, name } = req.body;
  
  console.log('✅ Проверка кода:', phone, code);
  
  // Проверяем код
  if (codes.get(phone) !== code) {
    return res.status(400).json({ error: 'Неверный код' });
  }
  
  // Проверяем username
  for (let user of users.values()) {
    if (user.username === username) {
      return res.status(400).json({ error: 'Username занят' });
    }
  }
  
  // Создаем пользователя
  const userId = Date.now().toString();
  const newUser = {
    id: userId,
    phone,
    username,
    name,
    avatar: null,
    createdAt: new Date()
  };
  
  users.set(userId, newUser);
  codes.delete(phone);
  
  console.log('✅ Новый пользователь:', username);
  
  res.json({
    success: true,
    userId,
    token: 'token_' + userId
  });
});

// ========== ВХОД ==========
app.post('/api/login', (req, res) => {
  const { phone } = req.body;
  
  // Ищем пользователя
  let foundUser = null;
  for (let user of users.values()) {
    if (user.phone === phone) {
      foundUser = user;
      break;
    }
  }
  
  if (!foundUser) {
    return res.status(404).json({ error: 'Пользователь не найден' });
  }
  
  // Генерируем код
  const code = generateCode();
  codes.set(phone, code);
  
  console.log(`🔑 Код входа для ${phone}: ${code}`);
  
  res.json({ 
    success: true,
    code: code
  });
});

app.post('/api/login/verify', (req, res) => {
  const { phone, code } = req.body;
  
  // Проверяем код
  if (codes.get(phone) !== code) {
    return res.status(400).json({ error: 'Неверный код' });
  }
  
  // Находим пользователя
  let foundUser = null;
  for (let user of users.values()) {
    if (user.phone === phone) {
      foundUser = user;
      break;
    }
  }
  
  codes.delete(phone);
  
  res.json({
    success: true,
    userId: foundUser.id,
    token: 'token_' + foundUser.id,
    user: foundUser
  });
});

// ========== ПРОФИЛЬ ==========
app.get('/api/profile/:userId', (req, res) => {
  const user = users.get(req.params.userId);
  
  if (!user) {
    return res.status(404).json({ error: 'Пользователь не найден' });
  }
  
  res.json(user);
});

app.post('/api/profile/update', (req, res) => {
  const { userId, name, bio } = req.body;
  
  const user = users.get(userId);
  if (user) {
    if (name) user.name = name;
    if (bio) user.bio = bio;
    console.log('✏️ Профиль обновлен:', user.username);
  }
  
  res.json({ success: true });
});

// ========== ПОИСК ПОЛЬЗОВАТЕЛЕЙ ==========
app.get('/api/search/:query', (req, res) => {
  const query = req.params.query.toLowerCase();
  const results = [];
  
  for (let user of users.values()) {
    if (user.username.includes(query) || 
        user.name.toLowerCase().includes(query)) {
      results.push({
        id: user.id,
        username: user.username,
        name: user.name
      });
    }
  }
  
  console.log(`🔍 Поиск "${query}": найдено ${results.length}`);
  res.json(results);
});

// ========== ПОЛУЧЕНИЕ СООБЩЕНИЙ ==========
app.get('/api/messages/:userId1/:userId2', (req, res) => {
  const { userId1, userId2 } = req.params;
  
  const chatMessages = messages.filter(msg => 
    (msg.from === userId1 && msg.to === userId2) ||
    (msg.from === userId2 && msg.to === userId1)
  );
  
  res.json(chatMessages);
});

// ========== WEBSOCKET ДЛЯ СООБЩЕНИЙ ==========
io.on('connection', (socket) => {
  console.log('👤 Новое подключение');
  
  socket.on('auth', (data) => {
    const { userId } = data;
    connections.set(userId, socket.id);
    socket.userId = userId;
    
    const user = users.get(userId);
    if (user) {
      console.log(`✅ ${user.username} подключился`);
    }
  });
  
  socket.on('message', (data) => {
    const { from, to, text } = data;
    
    // Сохраняем сообщение
    const message = {
      id: Date.now().toString(),
      from,
      to,
      text,
      time: new Date()
    };
    
    messages.push(message);
    
    // Отправляем получателю
    const recipientSocket = connections.get(to);
    if (recipientSocket) {
      io.to(recipientSocket).emit('new_message', message);
      console.log('💬 Сообщение доставлено');
    }
    
    // Подтверждение отправителю
    socket.emit('message_sent', { id: message.id });
  });
  
  socket.on('disconnect', () => {
    if (socket.userId) {
      connections.delete(socket.userId);
      const user = users.get(socket.userId);
      if (user) {
        console.log(`👋 ${user.username} отключился`);
      }
    }
  });
});

// ========== ЗАПУСК СЕРВЕРА ==========
const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
  console.log('');
  console.log('╔════════════════════════════════╗');
  console.log('║  🚀 СЕРВЕР УСПЕШНО ЗАПУЩЕН!   ║');
  console.log('╠════════════════════════════════╣');
  console.log(`║  Порт: ${PORT}                      ║`);
  console.log('║  Статус: Онлайн ✅             ║');
  console.log('╚════════════════════════════════╝');
  console.log('');
});

// Держим сервер активным
setInterval(() => {
  console.log(`💓 Сервер активен | Пользователей: ${users.size} | Сообщений: ${messages.length}`);
}, 60000);