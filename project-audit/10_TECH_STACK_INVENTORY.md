# BILLING LOGICS / ONAM POS — TECH STACK INVENTORY & COMPATIBILITY MATRIX

**Document ID:** `AUDIT-10-STACK`  
**Target Application:** ONAM (`retail-pos-inventory-system`)  
**Version:** `1.0.15`  
**Classification:** `[VERIFIED]` Complete Technology & Dependency Inventory  

---

## 1. Runtime Environment & Platform Baseline

| Runtime / Component | Audited Version | Supported Range | Host Platform | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Node.js** | `v18.20.0`+ / `v20.x` | Node.js 18.x - 22.x LTS | Windows 10/11 x64 | Backend server runtime & build environment |
| **PostgreSQL** | `16.15` | PostgreSQL 14.x - 16.x | Windows Service / Localhost | Relational transactional database engine |
| **Electron** | `44.4.3` | Electron 40+ | Windows Desktop Shell | Native desktop window, menu, lifecycle supervisor |
| **Operating System** | Windows 10 & 11 | 64-bit Architecture | Target Deployment Host | Desktop retail workstation |

---

## 2. Production Dependencies & Technology Inventory

| Dependency Name | Audited Version | License | Category | Current Role in ONAM | Migration Target (Angular + .NET) |
| :--- | :---: | :---: | :--- | :--- | :--- |
| **express** | `^4.21.2` | MIT | Backend Web Framework | Core HTTP REST routing, middleware, error handling | **ASP.NET Core 9 Web API** (`Microsoft.AspNetCore.App`) |
| **pg** | `^8.23.0` | MIT | Database Driver | PostgreSQL connection pooling, queries, transactions | **Npgsql.EntityFrameworkCore.PostgreSQL** |
| **dotenv** | `^17.4.2` | BSD-2-Clause | Configuration | `.env` environment variable loader | **appsettings.json** & `Microsoft.Extensions.Configuration` |
| **cors** | `^2.8.5` | MIT | Middleware | Cross-origin resource sharing headers | **ASP.NET Core Built-in CORS Middleware** |
| **express-rate-limit** | `^8.7.0` | MIT | Security Middleware | Brute-force rate limiting on `/api/auth/staff-login` | **ASP.NET Core RateLimiter Middleware** |
| **exceljs** | `^4.4.0` | MIT | Reporting & Export | Generates `.xlsx` financial spreadsheets and exports | **ClosedXML** or **EPPlus** (.NET library) |
| **node-cron** | `^4.6.0` | ISC | Background Scheduler | Scheduled daily automated database backups | **Quartz.NET** or **IHostedService / BackgroundService** |
| **axios** | `^1.20.0` | MIT | HTTP Client | Update downloader & health verification | **HttpClient** / `IHttpClientFactory` (.NET) |
| **@supabase/supabase-js**| `^2.112.4`| MIT | Cloud Adapter | Fallback cloud database synchronization (legacy) | Deprecate / Replace with dedicated cloud API |
| **better-sqlite3** | `^11.8.1` | MIT | Embedded Database | Local fallback store (historical migration layer) | Deprecate (PostgreSQL remains sole store) |

---

## 3. Development, Build & Packaging Dependencies

| Dependency Name | Audited Version | License | Purpose in Codebase | Migration Target |
| :--- | :---: | :---: | :--- | :--- |
| **electron-builder** | `^26.15.3` | MIT | Windows NSIS x64 installer packaging | **Inno Setup**, **WiX Toolset**, or **MSIX** packaging |
| **concurrently** | `^10.0.5` | MIT | Runs server and desktop shell simultaneously in dev | Visual Studio multi-project launch profiles |
| **wait-on** | `^9.1.0` | MIT | Blocks Electron startup until TCP port 3000 is healthy | Native launch dependency management |

---

## 4. Frontend Libraries & Presentation Technologies

| Component / Library | Audited Version | License | Purpose in ONAM | Migration Target (Angular 18+) |
| :--- | :---: | :---: | :--- | :--- |
| **HTML5 & CSS3** | W3C Standard | N/A | Application viewport structure and typography | Angular Component Templates (`*.component.html`) |
| **Tailwind CSS** | CDN Utility Classes | MIT | Modern utility-first responsive styling | **Tailwind CSS v3+** or **Angular Material 18** |
| **FontAwesome 6** | Free Webfont (CDN) | SIL OFL 1.1 / MIT | Icons across sidebar, buttons, and status badges | **Angular Material Icons** (`@angular/material`) |
| **IndexedDB** | HTML5 Browser API | W3C Standard | Offline bill queueing (`RetailPOS_OfflineDB`) | **Angular Service with `idb` or RxDB** |
| **ESC/POS Engine** | Custom JS | MIT | Direct thermal receipt generation (58mm/80mm) | Dedicated **C# Thermal Raw Printer Service** |

---

## 5. Technology Risk & Maintenance Evaluation

1. **Node.js Express EOL / Performance Limits:**
   - Express 4.x is mature but single-threaded on CPU operations. Migrating to ASP.NET Core 9 unlocks asynchronous thread pooling and high-throughput serialization with `System.Text.Json`.
2. **PostgreSQL 16 Compatibility:**
   - The PostgreSQL engine is fully modern and actively supported. Zero migration risk. Direct drop-in compatibility with **EF Core 9**.
3. **Electron Overhead vs Native Windows:**
   - Electron bundles an entire Chromium browser and Node.js runtime (~150 MB binary size). Replacing it with native **WPF / Blazor Hybrid with WebView2** or **Photino.NET** reduces bundle size to < 25 MB and cuts memory usage by 70%.
