import { google } from "googleapis";
import {
  SalesRecord,
  VendorSales,
  SalesData,
  MonthlySales,
} from "@/types/sales";

const project_id = process.env.GOOGLE_SHEETS_PROJECT_ID;
const private_key = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
const service_account = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
const sheet_id = process.env.SHEET_ID;

if (!project_id || !private_key || !service_account || !sheet_id) {
  throw new Error("Missing required Google Sheets environment variables");
}

const auth = new google.auth.GoogleAuth({
  credentials: {
    type: "service_account",
    project_id,
    private_key,
    client_email: service_account,
  },
  scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
});

// Function to normalize vendor names for consistency
function normalizeVendorName(name: string): string {
  if (!name) return "";

  // Trim and normalize basic formatting
  const normalized = name.trim().replace(/\s+/g, " ");

  // Specific mappings for known variations (case-insensitive)
  const nameMap: Record<string, string> = {
    "daniel ortiz": "Daniel Ortíz",
    "DANIEL ORTIZ": "Daniel Ortíz",
    "Daniel Ortiz": "Daniel Ortíz",
    "daniel ortíz": "Daniel Ortíz",
    "DANIEL ORTÍZ": "Daniel Ortíz",
    // Add more mappings as needed
  };

  // Check for exact matches first (case-insensitive)
  const lowerName = normalized.toLowerCase();
  for (const [key, value] of Object.entries(nameMap)) {
    if (key.toLowerCase() === lowerName) {
      return value;
    }
  }

  // If no exact match, return the name with proper capitalization
  return normalized
    .split(" ")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

// Function to parse currency values (e.g., "$800,000.00" -> 800000)
function parseCurrency(value: string | undefined): number {
  if (!value) return 0;
  // Remove $ and commas, then parse
  const cleaned = value.replace(/[$,]/g, "");
  return parseFloat(cleaned) || 0;
}

export async function getSalesData(year?: number): Promise<SalesData> {
  try {
    const sheets = google.sheets({ version: "v4", auth });

    // Read from "ventas" sheet, columns A to F
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: sheet_id,
      range: "ventas!A:G",
    });

    const rows = response.data.values;
    if (!rows || rows.length === 0) {
      throw new Error("No data found in sheet");
    }

    // Use provided year or default to current year
    const targetYear = year || new Date().getFullYear();

    // Log raw data from Google Sheets
    console.log("=== RAW DATA FROM GOOGLE SHEETS ===");
    console.log("Total rows:", rows.length);
    console.log("First row (headers):", rows[0]);
    console.log("Sample data rows:", rows.slice(1, 4)); // Show first 3 data rows
    console.log("Last row:", rows[rows.length - 1]);
    console.log("Target year:", targetYear);

    console.log("================================");

    // Skip header row, filter for target year, and process data
    const records: SalesRecord[] = rows
      .slice(1)
      .filter((row) => {
        // Filter to only include rows where column A (year) matches target year
        const year = row[0];
        const yearValue = parseInt(String(year));
        return (
          year === targetYear ||
          year === String(targetYear) ||
          yearValue === targetYear
        );
      })
      .map((row) => {
        const originalVendedor = row[3] || "";
        const normalizedVendedor = normalizeVendorName(originalVendedor);

        // Log when normalization changes a name
        if (originalVendedor !== normalizedVendedor) {
          console.log(
            `Normalized vendor: "${originalVendedor}" -> "${normalizedVendedor}"`
          );
        }

        return {
          mes: row[1] || "", // Column B - Mes
          cliente: row[2] || "", // Column C - Cliente
          vendedor: normalizedVendedor, // Column D - Asesor (normalized)
          sucursal: row[4] || "", // Column E - Sucursal
          monto_negocio: parseFloat(row[5]) || 0, // Column F - Monto (sin IVA)
          fuente: row[6] || "", // Column G - Fuente
        };
      });

    // Log processed records
    console.log("=== PROCESSED RECORDS ===");
    console.log("Total records:", records.length);
    console.log("Sample records:", records.slice(0, 3));
    console.log("Column mapping:");
    console.log(
      "- mes (row[1]):",
      records.slice(0, 3).map((r) => r.mes)
    );
    console.log(
      "- vendedor (row[3]):",
      records.slice(0, 3).map((r) => r.vendedor)
    );
    console.log(
      "- cliente (row[2]):",
      records.slice(0, 3).map((r) => r.cliente)
    );
    console.log(
      "- sucursal (row[4]):",
      records.slice(0, 3).map((r) => r.sucursal)
    );
    console.log(
      "- monto_negocio (row[5]):",
      records.slice(0, 3).map((r) => r.monto_negocio)
    );
    console.log(
      "- fuente (row[6]):",
      records.slice(0, 3).map((r) => r.fuente)
    );
    console.log("================================");

    // Group by vendor and calculate totals
    const vendorMap = new Map<string, VendorSales>();

    records.forEach((record) => {
      if (!vendorMap.has(record.vendedor)) {
        vendorMap.set(record.vendedor, {
          vendedor: record.vendedor,
          totalSales: 0,
          totalAmount: 0,
          salesCount: 0,
          averageAmount: 0,
        });
      }

      const vendor = vendorMap.get(record.vendedor)!;
      vendor.totalSales += 1; // Count each record as 1 sale
      vendor.totalAmount += record.monto_negocio;
      vendor.salesCount += 1;
    });

    // Calculate averages
    vendorMap.forEach((vendor) => {
      vendor.averageAmount = vendor.totalAmount / vendor.salesCount;
    });

    const vendors = Array.from(vendorMap.values()).sort(
      (a, b) => b.totalAmount - a.totalAmount
    );

    // Group by month and calculate totals
    const monthlyMap = new Map<string, MonthlySales>();

    records.forEach((record) => {
      if (!monthlyMap.has(record.mes)) {
        monthlyMap.set(record.mes, {
          mes: record.mes,
          totalAmount: 0,
          salesCount: 0,
        });
      }

      const month = monthlyMap.get(record.mes)!;
      month.totalAmount += record.monto_negocio;
      month.salesCount += 1;
    });

    const monthlySales = Array.from(monthlyMap.values()).sort((a, b) => {
      const monthOrder = [
        "Enero",
        "Febrero",
        "Marzo",
        "Abril",
        "Mayo",
        "Junio",
        "Julio",
        "Agosto",
        "Septiembre",
        "Octubre",
        "Noviembre",
        "Diciembre",
      ];
      return monthOrder.indexOf(a.mes) - monthOrder.indexOf(b.mes);
    });

    const totalSales = records.length; // Total number of sales records
    const totalAmount = records.reduce(
      (sum, record) => sum + record.monto_negocio,
      0
    );

    // Log final processed data
    console.log("=== FINAL PROCESSED DATA ===");
    console.log(
      "Vendors found:",
      vendors.map((v) => v.vendedor)
    );
    console.log(
      "Months found:",
      monthlySales.map((m) => m.mes)
    );
    console.log("Total sales:", totalSales);
    console.log("Total amount:", totalAmount);
    console.log("================================");

    return {
      records,
      vendors,
      monthlySales,
      totalSales,
      totalAmount,
      sucursalData: {},
      vendorData: {},
    };
  } catch (error) {
    console.error("Error fetching sales data:", error);
    throw error;
  }
}

export async function getVendorData(
  year?: number
): Promise<Map<string, number>> {
  try {
    const sheets = google.sheets({ version: "v4", auth });
    const targetYear = year || new Date().getFullYear();

    // Read from "Colaboradores" sheet - Column E es la Meta Mensual Ventas única
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: sheet_id,
      range: "Colaboradores!A:E",
    });

    const rows = response.data.values;
    if (!rows || rows.length === 0) {
      console.log("No data found in Colaboradores sheet");
      return new Map();
    }

    // Skip header row and process data
    const vendorMap = new Map<string, number>();

    rows.slice(1).forEach((row) => {
      const originalVendedor = row[0] || ""; // Column A - Vendedor/Colaborador
      const normalizedVendedor = normalizeVendorName(originalVendedor);

      // Meta mensual única (Columna E - Meta Mensual Ventas)
      const metaMensual = parseCurrency(row[4]);

      // Log when normalization changes a name
      if (originalVendedor !== normalizedVendedor) {
        console.log(
          `Normalized vendor goal: "${originalVendedor}" -> "${normalizedVendedor}"`
        );
      }

      if (normalizedVendedor && metaMensual > 0) {
        vendorMap.set(normalizedVendedor, metaMensual);
      }
    });

    console.log(`=== VENDOR METAS DATA (${targetYear}) ===`);
    console.log("Vendor targets:", Object.fromEntries(vendorMap));
    console.log("================================");

    return vendorMap;
  } catch (error) {
    console.error("Error fetching vendor metas data:", error);
    return new Map();
  }
}
export async function getSucursalData(
  year?: number
): Promise<Map<string, number>> {
  try {
    const sheets = google.sheets({ version: "v4", auth });
    const targetYear = year || new Date().getFullYear();

    // Read from "Metas" sheet: A = Sucursal, una columna de meta por año
    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: sheet_id,
      range: "Metas!A:Z",
    });

    const rows = response.data.values;
    if (!rows || rows.length === 0) {
      throw new Error("No data found in Metas sheet");
    }

    // Buscar la columna cuyo encabezado contenga el año (p. ej. "Meta 2027").
    // Si ningún encabezado lo trae, se usa la convención original:
    // B = 2025, C = 2026, D = 2027, etc.
    const headers = rows[0].map((h) => String(h ?? ""));
    let metaColumn = headers.findIndex(
      (h, i) => i > 0 && h.includes(String(targetYear))
    );
    if (metaColumn === -1) {
      metaColumn = targetYear - 2025 + 1;
      console.warn(
        `Metas: no hay encabezado con el año ${targetYear}; se usa la columna ${metaColumn + 1}`
      );
    }

    // Skip header row and process data
    const sucursalMap = new Map<string, number>();

    rows.slice(1).forEach((row) => {
      const sucursal = row[0] || ""; // Column A - Sucursal
      const metaMensual = parseCurrency(row[metaColumn]);

      if (sucursal && metaMensual > 0) {
        sucursalMap.set(sucursal, metaMensual);
      }
    });

    // Get the annual goal from the last item in sucursalMap (total monthly goal * 12)
    const mapEntries = Array.from(sucursalMap.entries());
    const lastEntry = mapEntries[mapEntries.length - 1];
    const annualGoal = lastEntry ? lastEntry[1] * 12 : 0;

    console.log(`=== METAS DATA (${targetYear}) ===`);
    console.log("Branch targets:", Object.fromEntries(sucursalMap));
    console.log(
      "Total monthly goal (last item):",
      lastEntry ? lastEntry[1] : 0
    );
    console.log("Annual goal (monthly * 12):", annualGoal);
    console.log("================================");

    return sucursalMap;
  } catch (error) {
    console.error("Error fetching metas data:", error);
    return new Map();
  }
}

// Function to fetch colaboradores list from 'Colaboradores' tab (Column A)
export async function getColaboradores(): Promise<string[]> {
  try {
    const sheets = google.sheets({ version: "v4", auth });

    const response = await sheets.spreadsheets.values.get({
      spreadsheetId: sheet_id,
      range: "Colaboradores!A2:C",
    });

    const rows = response.data.values;
    if (!rows || rows.length === 0) {
      return [];
    }

    // Filter non-empty colaboradores from Column A
    const colaboradores = rows
      .map((row) => (row[0] ? String(row[0]).trim() : ""))
      .filter((nombre) => nombre.length > 0);

    return Array.from(new Set(colaboradores));
  } catch (error) {
    console.error("Error fetching colaboradores from Google Sheets:", error);
    return [];
  }
}

