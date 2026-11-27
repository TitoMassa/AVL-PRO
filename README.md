# EFISAT AVL-PRO · Ecosistema PWA de Transporte Público y Gestión de Flotas

Aplicación Web Progresiva (**PWA**) basada íntegramente en el ecosistema de telemática y transporte de pasajeros **EFISAT+**: consolas embarcadas **U+ Touch** y **U+ Pro**, plataforma central de operaciones **Smart Move Pro** (con Despacho en Vivo, Ingeniería de Líneas/Paradas, Horarios y Diagramas Espacio-Tiempo) y aplicación ciudadana **¿Cuándo Llega? / ¿Cuándo Pasa?**.

## Módulos Integrados en Tiempo Real

Todos los módulos comparten un único motor reactivo AVL (`TransitContext`) con persistencia local (`localStorage`), sincronización en vivo entre pestañas (`BroadcastChannel`) y soporte offline mediante Service Worker (`public/sw.js` con caché de shell y tiles OpenStreetMap/CARTO).

### 1. Consola Embarcada EFISAT U+ Touch y U+ Pro
- **Doble modo de hardware**:
  - **U+ Touch**: interfaz táctil automotriz de 7" de alto contraste con barra horizontal de desviación, mapa dividido y dock de acceso rápido.
  - **U+ Pro**: carcasa industrial robusta con diodos LED de estado (`PWR`, `GPS`, `GPRS`, `MSG`, `SOS`), teclas físicas laterales `F1`–`F6` y barra de acciones inferiores con feedback sonoro sintetizado.
- **Control de Puntualidad en Tiempo Real (`±MM:SS`)**: indicador semafórico de **Adelanto / En Horario / Atraso / Atraso Crítico** calculado contra los Puntos de Control (PC) del diagrama.
- **Navegación GPS Real del Celular (`watchPosition`) + Simulador en Ruta**:
  - Proyección sobre traza polilínea, detección automática de paso por geocercas de Puntos de Control, alertas de **Desvío de Recorrido** (> 125 m fuera de corredor) y **Exceso de Velocidad**.
  - Acelerómetro 3 ejes (`DeviceMotionEvent`) para detección de frenadas y giros bruscos.
  - Generador en 1 toque **"Crear circuito de prueba en MI ubicación GPS"** para probar navegación real en campo desde el celular.
  - **Wake Lock API** y modo **Pantalla Completa** para montaje en tablero.
- **Organizador de Frecuencia (Headway)**: muestra en vivo distancia y minutos respecto al coche adelante y coche atrás en el mismo ramal.
- **Efi Audio (TTS en Español)**: anuncios automáticos de próxima parada, puntos de control y peligros viales (*"Atención, a 300 metros cruce ferrocarril Mitre"*).
- **Contador de Pasajeros & Validador SUBE/MIFARE**, **Mensajería Bidireccional** (mensajes predefinidos `M01`–`M08` + texto libre + bloqueo de llamada en movimiento), **Checklist Digital IRAM 3810** (Check-In / Check-Out) y **Botón de Pánico Silencioso (SOS)**.

### 2. Plataforma Central Smart Move Pro
- **Monitor Satelital AVL**: mapa interactivo (Oscuro / Calles / Satélite) con marcadores orientados por rumbo, filtro por línea, inspector telemétrico de unidad y envío directo de órdenes a consolas U+.
- **Despacho en Vivo**: asignación inmediata de Línea, Bandera/Ramal, Interno y Chofer con sincronización instantánea hacia la consola del conductor.
- **Gestión de Líneas, Banderas, Recorridos y Paradas**: CRUD completo + **editor interactivo sobre mapa** para trazar vértices, colocar paradas y Puntos de Control, configurar radios de geocerca, marcar paradas usando el GPS actual del celular y generar automáticamente el ramal de vuelta.
- **Horarios y Diagramas**:
  - Tipos de día (`Hábil`, `Sábado`, `Domingo`), generador automático de salidas por frecuencia y exportación **CSV**.
  - **Diagrama Espacio-Tiempo (Cuadro de Marcha / Marey)** interactivo en SVG superponiendo servicios planificados vs. trayectorias GPS reales en vivo.
- **Flota, Conductores, IRAM 3810, Alertas y Respaldo**: altas/bajas de coches y legajos, auditoría de checklists IRAM 3810, cola de alertas SOS/velocidad/desvío y respaldo completo **Exportar / Importar JSON**.

### 3. App Ciudadana ¿Cuándo Llega? / ¿Cuándo Pasa?
- Consulta en tiempo real de arribos por código de parada, calle o selector `Línea → Bandera → Parada`.
- Tiempos estimados satelitales en vivo combinados con horarios programados, mostrando **Interno**, distancia en metros, **Piso Bajo accesible**, **A/A** y **nivel de ocupación en tiempo real**.
- **Paradas Cercanas** calculadas mediante GPS real del teléfono con distancia a pie y mapa interactivo.
- **Paradas Favoritas**, **Alertas de Arribo** (sonido + vibración + voz al faltar 2 min) y **Cartel Inteligente LED de Parada (Modo Tótem)**.

## Desarrollo Local

```bash
npm install
npm run dev
```

Compilación de producción:

```bash
npm run build
npm run preview
```
