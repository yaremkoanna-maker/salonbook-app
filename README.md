# BeautySlot — вебзастосунок для запису до салону краси

BeautySlot призначений для адміністратора салону та клієнта. Застосунок допомагає уникнути накладок у розкладі та скорочує час пошуку вільних вікон.

## MVP-функції

- Додавання, перегляд, редагування та видалення записів із даними клієнта, послуги, дати й часу.
- Фільтрація записів за датою.

## AI-функції

- **AI-1:** виділення послуги, дати й часу з повідомлення клієнта.
- **AI-2:** пошук за записами салону через embeddings і pgvector; відповідь формується лише за знайденими джерелами.
- **AI-3:** локальний AI-агент перевіряє розклад і створює запис через обмежені інструменти; видалення записів агентом не підтримується.

## Технології

- **Клієнт:** HTML, CSS, JavaScript.
- **Сервер:** Node.js та Express.
- **База даних:** PostgreSQL із розширенням pgvector.
- **AI-сервіс:** локальна Ollama з `qwen3:4b-instruct` і `embeddinggemma:latest`.

## Передумови

Потрібні Node.js 18 або новіший, Docker із Compose/CLI, а також [Ollama](https://ollama.com/). Завантажте моделі:

```powershell
ollama pull qwen3:4b-instruct
ollama pull embeddinggemma:latest
```

Переконайтеся, що Ollama доступна на `http://localhost:11434`.

## PostgreSQL і pgvector

Якщо контейнера `ragdb` ще немає, створіть його. Введіть власний локальний пароль у запиті; не додавайте його до файлів проєкту:

```powershell
$env:POSTGRES_PASSWORD = Read-Host "Локальний пароль PostgreSQL"
docker run --name ragdb -e "POSTGRES_PASSWORD=$env:POSTGRES_PASSWORD" -p 5433:5432 -d pgvector/pgvector:pg16
```

Для вже створеного контейнера запустіть:

```powershell
docker start ragdb
```

Створіть розширення й таблицю (команда безпечна для повторного запуску):

```powershell
Get-Content .\src\schema.sql | docker exec -i ragdb psql -U postgres -d postgres
```

Перед запуском застосунку налаштуйте підключення. `PGPASSWORD` зберігається лише в середовищі поточного термінала:

```powershell
$env:PGHOST = "localhost"
$env:PGPORT = "5433"
$env:PGUSER = "postgres"
$env:PGDATABASE = "postgres"
$env:PGPASSWORD = Read-Host "Локальний пароль PostgreSQL"
```

Замість набору `PG*` змінних можна передати `DATABASE_URL`. Не додавайте пароль до Git або спільних файлів. Ollama налаштовується через `OLLAMA_ENDPOINT`, `OLLAMA_CHAT_MODEL`, `OLLAMA_EMBEDDING_MODEL` і `OLLAMA_TIMEOUT_MS` (від 1 до 180000 мс); стандартні значення: `http://localhost:11434`, `qwen3:4b-instruct`, `embeddinggemma:latest` і 120000 мс.

## Запуск

У корені проєкту виконайте:

```powershell
npm install
npm start
```

Відкрийте `http://localhost:3000`. Записи живуть у пам’яті до перезапуску сервера, а їхній пошуковий індекс зберігається в PostgreSQL. Для наповнення 12 тестовими записами запустіть у другому терміналі:

```powershell
npm run seed:demo
```

Скрипт додає демо-записи до запущеного сервера й переіндексовує їх. У вебінтерфейсі також є кнопка «Переіндексувати записи».

## API та перевірка

- `GET /api/bookings` — список записів, відсортований за часом.
- `POST /api/bookings`, `PUT /api/bookings/:id`, `DELETE /api/bookings/:id` — CRUD; створення та редагування автоматично оновлюють векторний індекс.
- `POST /api/ai/parse-booking` з `{"message":"..."}` — AI-1; отримані значення можна перевірити у формі перед збереженням.
- `POST /api/ai/reindex` — повна переіндексація записів у пам’яті.
- `POST /api/ai/ask` з `{"question":"Коли наступний запис Ірини?"}` — AI-2; повертає відповідь і до трьох знайдених джерел.
- `POST /api/ai/agent` з `{"text":"Запиши Ірину на стрижку завтра о 14:00"}` — AI-3; використовує `get_today`, `list_bookings(date)` (час у відповіді — Europe/Kyiv) і `create_booking(client, service, date_time)` (час на вході — ISO 8601 UTC із `Z`), повертає відповідь та журнал дій і зупиняється максимум після п’яти кроків. Інструмента видалення немає.

У вебінтерфейсі блок AI-3 показує відповідь і виконані дії; після кожного успішного запиту список розкладу оновлюється.

Запустіть `npm test`, щоб виконати модульні й інтеграційні тести без підключення до PostgreSQL або Ollama.
