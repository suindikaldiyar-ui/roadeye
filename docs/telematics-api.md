# Телематика «Сункар МС» / CityPoint, API v2.1 — выжимка для RoadEye

Источники: «Suncar_MS_API_RUS.pdf» (Сункар МС) и docs.citypoint.ru (CityPoint).
Системы — аналоги: пути, авторизация и формат одинаковые, отличаются адрес сервера, учётки и лимиты.
Пункты **[проверить]** не указаны в документации явно — уточнить по реальному ответу API.

## Сервер

| Система | Боевой адрес (из примеров в доке) | Базовый лимит |
|---|---|---|
| Сункар МС | `https://api.suncarms.kz` | 500 запросов в сутки |
| CityPoint | `https://api.citypoint.ru` | 100 запросов в сутки |

- **Наш сервер — Сункар МС: `https://api.suncarms.kz`** (подтверждено выдавшими ключи). Ключи на сервер CityPoint не отправлять; документация CityPoint используется только как описание тех же методов.
- Только HTTPS. Формат JSON API: `Accept: application/vnd.api+json` (допускается `application/json`).
- Все даты в UTC, ISO 8601 (`YYYY-MM-DDTHH:MM:SSZ`).
- В примерах встречаются оба префикса, но на `api.suncarms.kz` работает только `/v2.1/...`; `/api/v2.1/...` отдаёт 404 от nginx (проверено 23.12.2026).

## Лимиты и рекомендации поставщика

- Суточный лимит — по тарифу (выше), расширяется платно.
- Частота: стандартные — 30 / 10 с, словари — 30 / 10 с, история — 40 / 10 с. Сверх — `429`.
- Retry обязателен: повтор через 2–3–10 с при `429` и недоступности сервера.
- Текущее состояние ТС — **не чаще раза в 60 с**. История — **раз в 300 с**. События — раз в 60 мин за последние 2 часа.
- Данные могут приходить «архивом» с задержкой (машина вне зоны связи) — запрашивать с запасом и отбрасывать дубликаты по id.
- Учитывать в счётчике и запросы `oauth/token` **[проверить, входят ли они в лимит]**.

## Авторизация (OAuth2, password grant)

```
POST {BASE}/v2.1/oauth/token
Content-Type: application/x-www-form-urlencoded

grant_type=password
client_id=<int>
client_secret=<string>
username=<логин учётки>
password=<пароль учётки>
scope=                      (для v2.1 можно пусто)
```
Ответ: `token_type: "Bearer"`, `expires_in` (по умолчанию **300 с**), `access_token` (JWT), `refresh_token`.

Обновление:
```
POST {BASE}/v2.1/oauth/token
grant_type=refresh_token
client_id=<int>
client_secret=<string>
refresh_token=<текущий refresh_token>
```
- refresh_token живёт до года, но **одноразовый**: каждое обновление выдаёт новую пару — сохранять новую.
- Пароль использовать как можно реже, только если refresh не сработал.
- Все запросы: `Authorization: Bearer <access_token>`.
- `401` — неверные логин/пароль/секрет или истёкший токен.

**user_id**: из payload JWT (вторая часть access_token, base64url) — поле `user_id`. Для учётки не меняется.

## Текущее состояние ТС

```
GET {BASE}/v2.1/user/<user_id>/cars/states
GET {BASE}/v2.1/user/<user_id>/cars/states/<car_id>
```
type `carState`: `Lat`, `Lon`, `Alt`, `Velocity` (скорость), `Direction` (градусы), время последнего пакета, `Sensors`.
Если связи нет — отдаётся последнее известное значение; свежесть проверять по времени пакета.

## Детальная история (точки GPS с временем)

```
GET {BASE}/v2.1/user/<user_id>/cars/<car_id>/history/full
    ?filter[histState]=gte(RecordDate,2021-10-01T22:52:24Z)
    &with_total_count=false
```
Каждая точка (`histState`): `RecordDate` (время пакета на устройстве), `Lat`, `Lon`, `Alt`, `Direction`, `Velocity`, `Sensors`.
По умолчанию сортировка по `RecordDate` по возрастанию. `page[limit]` до 100000.
Единицы `Velocity` в доке не указаны — **[проверить]** (сверить с веб-интерфейсом; вероятно км/ч).
Знаки `[ ] ( ) ,` в filter кодировать по RFC 3986.

## Видео

- Регистраторы: `GET {BASE}/api/v2.1/user/<user_id>/videoRecorders` → `VideoRecorderDevice` (`SerialNumber`, связь `Model`).
- Статус онлайн/офлайн:
  - `GET {BASE}/api/v2.1/user/<user_id>/videoRecorders/statuses`
  - `GET {BASE}/api/v2.1/user/<user_id>/cars/<car_id>/videoRecorder/status` → `IsOnline` (bool)
- Каналы на ТС: `GET {BASE}/api/v2.1/user/<user_id>/cars/<car_id>/videoChannels` → `VideoChannel` (`Name`, `Number`).
- **Online-видео:**
  ```
  GET {BASE}/api/v2.1/user/<user_id>/cars/<car_id>/videoChannels/<channel_id>/video
  Accept: */*
  Authorization: Bearer <access_token>
  ```
  Проверено 23.12.2026: путь `/v2.1/...`, а на `Accept: video/flv` из документации сервер отвечает 406.
  `200` — поток в теле; `303` + `Location` — поток на видеосервере; `404` — ТС/канал не найден; `503` — устройство не на связи.
  Не JSON API. Только FLV. Ошибки: «устройство офлайн», «прямая ссылка на видео не поддерживается».

## События и видеоподтверждения (видеоаналитика регистратора)

События ТС:
```
GET {BASE}/v2.1/user/<user_id>/cars/<car_id>/history/events/<datetime_from>/<datetime_to>
```
`history_event`: `Type`, `BeginRecordDate`, `EndRecordDate`, `BeginCoords {Lon,Lat}`, `EndCoords`, `ExtraData`. Период до 31 дня + 2 часа. Фильтр только по `Type`.

Видеоподтверждения событий (из документации CityPoint, по словам поставщика у Сункар МС работает так же):
```
GET {BASE}/api/v2.1/user/<user_id>/cars/<car_id>/history/events/<date_from>/<date_to>/videoEvidence
```
`videoEvidence`: `PhotoUrl`, `VideoUrl` (nullable); связи `Car`, `VideoRecorderDevice`, `Event`. Период до 1 месяца, `page[limit]` по умолчанию 100, `check_video` (bool).

Замечание: эти события создаёт ИИ самого регистратора (ADAS/DSM: уход с полосы, сближение, усталость, ремень и т.п.). Ямы он не ищет, поэтому для сканирования дороги основной источник — online-видео; видеоподтверждения — дополнительный дешёвый источник фото с координатами.

## Переменные в .env.local (только сервер, не в git)

```
CITYPOINT_API_URL=https://api.suncarms.kz
CITYPOINT_CLIENT_ID=
CITYPOINT_CLIENT_SECRET=
CITYPOINT_USERNAME=
CITYPOINT_PASSWORD=
```
