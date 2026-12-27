import { Ionicons } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as FileSystem from 'expo-file-system/legacy';
import { useFocusEffect, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Keyboard,
    KeyboardAvoidingView,
    Platform,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AdaptiveListPickerModal from '../../components/AdaptiveListPickerModal';
import {
  ActionItem,
  BreakdownList,
  BucketGrid,
  CHART_COLORS,
  EmptyState,
  FilterChip,
  FinancialCard,
  FinancialRow,
  LoadMoreRow,
  RankedList,
  SegmentedControl,
  STATUS_COLORS,
  SummaryHero,
  TrendChart,
  type BreakdownItem,
} from '../../components/financials/FinancialsUI';
import DocumentViewer from '../../components/DocumentViewer';
import { FeedbackTouchable } from '../../components/FeedbackTouchable';
import MinimizableBottomSheet from '../../components/MinimizableBottomSheet';
import ReceiptEditSheet from '../../components/receipts/ReceiptEditSheet';
import { useMinimizableSheet } from '../../hooks/useMinimizableSheet';
import { useThemeColors } from '../../hooks/useThemeColors';
import { apiClient, type WebAnalysisDownloadReportBody } from '../../services/api';
import { useFileStore } from '../../stores/fileStore';
import { UploadOptionsModal } from '../components/UploadOptionsModal';
import { useAuth } from '../context/auth';
import { persistentBottomNavContentPad } from '../../utils/persistentBottomNavInset';
import {
  appendFinancialRows,
  financialAmount,
  formatFinancialRowDate,
  formatMoney,
  isInvoiceOverdue,
  parseAmountFilter,
  paymentStatusOf,
  receiptSizeBuckets,
  sortFinancialRows,
} from '../../utils/financialsAnalytics';

import AppBackButton from '../../components/AppBackButton';
import AppHeaderIcon from '../../components/AppHeaderIcon';
import AppHeaderTitle from '../../components/AppHeaderTitle';

/** Rows shown initially in Recent Receipts / Recent Invoices. */
const FINANCIALS_LIST_PAGE_SIZE = 10;
/** Rows requested from the analytics endpoints per page (backend caps at 100). */
const FINANCIALS_FETCH_PAGE_SIZE = 50;
/** Auto-expand list when user scrolls near bottom (pixels). */
const FINANCIALS_AUTO_LOAD_THRESHOLD_PX = 120;

interface ComprehensiveAnalytics {
  receipts: {
    summary: {
      total_receipts: number;
      total_amount: number;
      average_amount: number;
      period_days: number;
      total_tax?: number;
      recent_30d?: number;
      recent_90d?: number;
    };
    categories: Array<{
      category: string;
      count: number;
      total_amount: number;
      percentage: number;
    }>;
    timeline: Array<{
      month: string;
      month_key?: string;
      count: number;
      total_amount: number;
    }>;
    payment_methods: Array<{
      method: string;
      count: number;
      total_amount: number;
    }>;
    top_businesses: Array<{
      business?: string;
      business_name?: string;
      count: number;
      total_amount: number;
    }>;
    size_distribution?: Array<{ range: string; count: number; total_amount: number; percentage?: number }>;
  };
  files: {
    types: Array<{
      type: string;
      count: number;
      percentage: number;
    }>;
    upload_trends: Array<{
      date: string;
      count: number;
    }>;
  };
  workspaces: {
    total_workspaces: number;
    workspace_details: Array<{
      name: string;
      file_count: number;
      member_count: number;
    }>;
  };
  forms: {
    total_forms: number;
    total_responses: number;
    form_details: Array<{
      name: string;
      response_count: number;
    }>;
  };
  summary: {
    period: string;
    period_days: number;
    total_files: number;
    total_documents?: number;
    total_chats?: number;
    total_size_mb: number;
    total_receipts: number;
    total_spending: number;
    total_workspaces: number;
    total_forms: number;
    total_invoices?: number;
    total_invoice_amount?: number;
  };
  invoices?: {
    overview: {
      total_invoices: number;
      total_amount: number;
      paid_amount: number;
      unpaid_amount: number;
      partial_amount: number;
      avg_invoice_amount: number;
      paid_count: number;
      unpaid_count: number;
      partial_count: number;
      overdue_count: number;
      overdue_amount: number;
    };
    payment_distribution: Array<{status: string; count: number; total_amount: number; percentage: number}>;
    category_distribution: Array<{category: string; count: number; total_amount: number; avg_amount: number; percentage: number}>;
    monthly_trends: Array<{month: string; month_key: string; count: number; total_amount: number; paid_count: number; unpaid_count: number}>;
    top_vendors: Array<{vendor_name: string; count: number; total_amount: number; avg_amount: number}>;
    aging_buckets: {
      '0-30': {count: number; amount: number};
      '31-60': {count: number; amount: number};
      '61-90': {count: number; amount: number};
      '90+': {count: number; amount: number};
    };
  };
  recentActivity?: string[];
}


type FinancialsPaging = {
  requestId: number;
  daysParam?: number;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  receiptCategory?: string;
  invoiceCategory?: string;
  options: { amountMin?: number; amountMax?: number; perPage: number };
  receiptPage: number;
  invoicePage: number;
  receiptTotal: number;
  invoiceTotal: number;
  loadingReceipts: boolean;
  loadingInvoices: boolean;
};

function strTrim(v: unknown): string {
  if (v == null) return '';
  const s = String(v).trim();
  return s;
}

/** Store / merchant from structured fields only (matches web + mobile file shapes; excludes filename). */
function getReceiptPrimaryStoreName(receipt: any): string {
  const j = receipt?.json_data;
  const rd =
    j?.receipt_data != null && typeof j.receipt_data === 'object'
      ? (j.receipt_data as Record<string, unknown>)
      : null;
  const candidates = [
    receipt?.store_name,
    receipt?.business_name,
    receipt?.merchant_name,
    receipt?.vendor_name,
    j?.store_name,
    j?.business_name,
    j?.merchant_name,
    j?.vendor_name,
    rd?.store_name,
    rd?.business_name,
    rd?.merchant_name,
    rd?.vendor_name,
  ];
  for (const c of candidates) {
    const s = strTrim(c);
    if (s) return s;
  }
  return '';
}

/** Title for receipt rows: primary store name, else file name, else placeholder. */
function getReceiptListTitle(receipt: any, index: number): string {
  const primary = getReceiptPrimaryStoreName(receipt);
  if (primary) return primary;
  for (const c of [receipt?.original_filename, receipt?.filename, receipt?.name]) {
    const s = strTrim(c);
    if (s) return s;
  }
  return `Receipt ${index + 1}`;
}

function getInvoiceListTitle(invoice: any, index: number): string {
  const j = invoice?.json_data;
  const candidates = [
    invoice?.vendor_name,
    invoice?.business_name,
    invoice?.vendor,
    j?.vendor_name,
    j?.business_name,
    j?.vendor,
    j?.merchant_name,
    j?.invoice_data?.vendor_name,
    j?.invoice_data?.business_name,
  ];
  for (const c of candidates) {
    const s = strTrim(c);
    if (s && s !== 'Unknown Vendor') return s;
  }
  return strTrim(invoice?.original_filename) || strTrim(invoice?.filename) || `Invoice ${index + 1}`;
}

export default function AnalyticsDashboard() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const listBottomPad = persistentBottomNavContentPad(insets.bottom, true);

  const [analytics, setAnalytics] = useState<ComprehensiveAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  /** Default window: last 12 months from today (matches common “1 year” financial view). */
  const [timePeriod, setTimePeriod] = useState('365');
  const [selectedCategory, setSelectedCategory] = useState('All'); // Category filter for receipts
  const [selectedInvoiceCategory, setSelectedInvoiceCategory] = useState('All'); // Category filter for invoices
  const [activeTab, setActiveTab] = useState<'receipts' | 'invoices'>('receipts');
  const [recentReceipts, setRecentReceipts] = useState<any[]>([]);
  const [recentInvoices, setRecentInvoices] = useState<any[]>([]);
  const [receiptListDisplayLimit, setReceiptListDisplayLimit] = useState(FINANCIALS_LIST_PAGE_SIZE);
  const [invoiceListDisplayLimit, setInvoiceListDisplayLimit] = useState(FINANCIALS_LIST_PAGE_SIZE);
  const lastAutoLoadAtRef = useRef(0);
  const analyticsRequestRef = useRef(0);
  const financialsPagingRef = useRef<FinancialsPaging | null>(null);
  const [financialsLoadError, setFinancialsLoadError] = useState(false);
  const [receiptsLoadError, setReceiptsLoadError] = useState(false);
  const [loadingMore, setLoadingMore] = useState<'receipt' | 'invoice' | null>(null);
  const [rowActions, setRowActions] = useState<{ item: any; kind: 'receipt' | 'invoice'; title: string } | null>(null);

  const { uploadFromGallery, uploadFromDocuments } = useFileStore();
  const uploadSheet = useMinimizableSheet();
  const [isUploading, setIsUploading] = useState(false);
  const [uploadTimeout, setUploadTimeout] = useState<ReturnType<typeof setTimeout> | null>(null);
  const [isOpeningPicker, setIsOpeningPicker] = useState(false);
  
  // Advanced filter states
  const [showAdvancedFilterModal, setShowAdvancedFilterModal] = useState(false);
  const [customDateFrom, setCustomDateFrom] = useState<string>('');
  const [customDateTo, setCustomDateTo] = useState<string>('');
  const [showDateFromPicker, setShowDateFromPicker] = useState(false);
  const [showDateToPicker, setShowDateToPicker] = useState(false);
  const [dateFromPickerValue, setDateFromPickerValue] = useState<Date>(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return d;
  });
  const [dateToPickerValue, setDateToPickerValue] = useState<Date>(() => new Date());
  const [amountMin, setAmountMin] = useState<string>('');
  const [amountMax, setAmountMax] = useState<string>('');
  const [storeVendorName, setStoreVendorName] = useState<string>('');
  const [useCustomFilters, setUseCustomFilters] = useState(false);
  /** Draft values in Advanced Filter modal; only applied on "Apply Filters" so typing doesn't refresh. */
  const [draftStoreVendorName, setDraftStoreVendorName] = useState<string>('');
  const [draftAmountMin, setDraftAmountMin] = useState<string>('');
  const [draftAmountMax, setDraftAmountMax] = useState<string>('');
  const [draftCustomDateFrom, setDraftCustomDateFrom] = useState<string>('');
  const [draftCustomDateTo, setDraftCustomDateTo] = useState<string>('');
  /** When opening date picker from Advanced Filter modal, update draft instead of applied. */
  const datePickerEditingDraftRef = useRef<'from' | 'to' | null>(null);
  /** iOS: commit draft only on Done; ref true = From/To picker was opened from Advanced Filter. */
  const fromPickerForDraftRef = useRef(false);
  const toPickerForDraftRef = useRef(false);
  /** iOS: reopen Advanced Filter modal after date picker closes (avoids two modals = freeze) */
  const [reopenAdvancedFilterAfterDatePicker, setReopenAdvancedFilterAfterDatePicker] = useState(false);
  /** True when we're reopening the Advanced Filter modal after iOS date picker; skip overwriting draft dates in sync. */
  const reopeningAfterDatePickerRef = useRef(false);

  /** When Advanced Filter modal opens, sync draft from current applied values so typing doesn't refresh until Apply. */
  useEffect(() => {
    if (!showAdvancedFilterModal) return;
    if (reopeningAfterDatePickerRef.current) {
      reopeningAfterDatePickerRef.current = false;
      return;
    }
    setDraftStoreVendorName(storeVendorName);
    setDraftAmountMin(amountMin);
    setDraftAmountMax(amountMax);
    setDraftCustomDateFrom(customDateFrom);
    setDraftCustomDateTo(customDateTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAdvancedFilterModal]);

  /** Format a Date as YYYY-MM-DD in local time (user's calendar date). Use when saving so the selected date is stored correctly. */
  const formatDateLocal = (date: Date): string => {
    if (Number.isNaN(date.getTime())) return '';
    const y = date.getFullYear();
    const m = date.getMonth() + 1;
    const d = date.getDate();
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };

  /** Parse YYYY-MM-DD to a Date at local midnight. Use when loading so the picker shows the correct calendar date. */
  const parseLocalDateString = (str: string): Date | null => {
    if (!str || typeof str !== 'string') return null;
    const parts = str.trim().split('-');
    if (parts.length !== 3) return null;
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);
    if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(day)) return null;
    const d = new Date(y, m, day);
    if (Number.isNaN(d.getTime())) return null;
    return d;
  };

  /** Format date from picker for saving: use local calendar date (YYYY-MM-DD) so no off-by-one. */
  const formatDateForInput = (date: Date) => (Number.isNaN(date.getTime()) ? '' : formatDateLocal(date));

  /** Human-readable period label: "last 7d" / "last 1yr" or "Jan 15 – Feb 12, 2025" for custom range. */
  const getPeriodLabel = (days: string, fromStr: string, toStr: string, useCustom: boolean): string => {
    if (useCustom && fromStr && toStr) {
      const fromDate = parseLocalDateString(fromStr);
      const toDate = parseLocalDateString(toStr);
      if (fromDate && toDate && !Number.isNaN(fromDate.getTime()) && !Number.isNaN(toDate.getTime())) {
        const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        return `${fmt(fromDate)} – ${fmt(toDate)}`;
      }
    }
    const n = days === '365' ? 365 : parseInt(String(days || '365'), 10) || 365;
    if (n === 7) return 'last 7d';
    if (n === 30) return 'last 30d';
    if (n === 90) return 'last 90d';
    if (n === 365) return 'last 1yr';
    return `last ${n}d`;
  };

  /** Return a valid Date for DateTimePicker; never pass Invalid Date (causes calendar not to display). */
  const getValidDate = (d: Date | undefined): Date => {
    if (d != null && !Number.isNaN(d.getTime())) return d;
    return new Date();
  };

  /** Wide min/max for filter date pickers so the spinner shows all months (not just Jan–Feb). */
  const filterDateMin = (() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 20);
    return d;
  })();
  const filterDateMax = (() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 1);
    return d;
  })();

  const handleDateFromChange = (event: any, selectedDate?: Date) => {
    if (!selectedDate) return;
    const formatted = formatDateForInput(selectedDate);
    const updateDraft = datePickerEditingDraftRef.current === 'from';
    if (Platform.OS === 'android') {
      setShowDateFromPicker(false);
      if (event?.type === 'set') {
        setDateFromPickerValue(selectedDate);
        if (updateDraft) { datePickerEditingDraftRef.current = null; setDraftCustomDateFrom(formatted); }
        else setCustomDateFrom(formatted);
      }
    } else {
      // iOS: only update spinner value; commit to draft/applied when user taps Done
      setDateFromPickerValue(selectedDate);
    }
  };

  const handleDateToChange = (event: any, selectedDate?: Date) => {
    if (!selectedDate) return;
    const formatted = formatDateForInput(selectedDate);
    const updateDraft = datePickerEditingDraftRef.current === 'to';
    if (Platform.OS === 'android') {
      setShowDateToPicker(false);
      if (event?.type === 'set') {
        setDateToPickerValue(selectedDate);
        if (updateDraft) { datePickerEditingDraftRef.current = null; setDraftCustomDateTo(formatted); }
        else setCustomDateTo(formatted);
      }
    } else {
      // iOS: only update spinner value; commit to draft/applied when user taps Done
      setDateToPickerValue(selectedDate);
    }
  };

  /** iOS From date picker Done: commit current dateFromPickerValue to draft or applied, then close. */
  const handleDateFromPickerDone = () => {
    const formatted = formatDateForInput(dateFromPickerValue);
    if (fromPickerForDraftRef.current) {
      fromPickerForDraftRef.current = false;
      datePickerEditingDraftRef.current = null;
      setDraftCustomDateFrom(formatted);
    } else {
      setCustomDateFrom(formatted);
    }
    setShowDateFromPicker(false);
    if (reopenAdvancedFilterAfterDatePicker) {
      reopeningAfterDatePickerRef.current = true;
      setReopenAdvancedFilterAfterDatePicker(false);
      setTimeout(() => setShowAdvancedFilterModal(true), 100);
    }
  };

  /** iOS To date picker Done: commit current dateToPickerValue to draft or applied, then close. */
  const handleDateToPickerDone = () => {
    const formatted = formatDateForInput(dateToPickerValue);
    if (toPickerForDraftRef.current) {
      toPickerForDraftRef.current = false;
      datePickerEditingDraftRef.current = null;
      setDraftCustomDateTo(formatted);
    } else {
      setCustomDateTo(formatted);
    }
    setShowDateToPicker(false);
    if (reopenAdvancedFilterAfterDatePicker) {
      reopeningAfterDatePickerRef.current = true;
      setReopenAdvancedFilterAfterDatePicker(false);
      setTimeout(() => setShowAdvancedFilterModal(true), 100);
    }
  };
  
  // Category selection modal states
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [showCategoryFilterModal, setShowCategoryFilterModal] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState<any>(null);
  const [categorizingReceipt, setCategorizingReceipt] = useState(false);
  
  // Payment status selection modal states
  const [showPaymentStatusModal, setShowPaymentStatusModal] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<any>(null);
  const [updatingPaymentStatus, setUpdatingPaymentStatus] = useState(false);

  // Edit receipt/invoice (ReceiptEditSheet — same items / auto-calc as Files kebab)
  const [showEditModal, setShowEditModal] = useState(false);
  const [editItem, setEditItem] = useState<any>(null);
  const [editType, setEditType] = useState<'receipt' | 'invoice'>('receipt');

  // Document viewer (View opens file; row tap opens edit modal)
  const [showDocumentViewer, setShowDocumentViewer] = useState(false);
  const [selectedFileForView, setSelectedFileForView] = useState<{
    fileId: string;
    fileName: string;
    fileType: string;
    fileCategory?: string;
  } | null>(null);

  /** Derive file type for DocumentViewer from filename extension. */
  const getFileTypeFromFilename = (filename: string | undefined) => {
    const name = (filename || '').toLowerCase();
    const ext = name.split('.').pop() || '';
    if (['pdf'].includes(ext)) return 'pdf';
    if (['doc', 'docx'].includes(ext)) return ext;
    if (['xls', 'xlsx'].includes(ext)) return ext;
    if (['ppt', 'pptx'].includes(ext)) return ext;
    if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'heif'].includes(ext)) return 'image';
    if (['txt', 'csv', 'json'].includes(ext)) return 'text';
    return ext || 'document';
  };

  /** Get file ID for API calls (analytics items may have id or file_id). */
  const getFileId = (item: any): number | null => {
    if (item?.id != null) {
      const n = Number(item.id);
      return Number.isNaN(n) ? null : n;
    }
    if (item?.file_id != null) {
      const n = Number(item.file_id);
      return Number.isNaN(n) ? null : n;
    }
    return null;
  };

  const openFileInViewer = (item: any) => {
    const fid = getFileId(item);
    const fileId = fid != null ? String(fid) : '';
    const fileName = item?.original_filename || item?.filename || item?.name || 'Document';
    const fileType = getFileTypeFromFilename(fileName);
    const fileCategory = item?.category || item?.file_kind || undefined;
    if (!fileId) return;
    setSelectedFileForView({ fileId, fileName, fileType, fileCategory });
    setShowDocumentViewer(true);
  };

  console.log('📊 AnalyticsDashboard component loaded', { hasUser: !!user, user: user?.username, authLoading });


  const loadAnalytics = useCallback(async (days = timePeriod) => {
    const requestId = ++analyticsRequestRef.current;
    try {
      setLoading(true);
      console.log('🔍 Loading analytics for', days, 'days');
      console.log('📊 Current state:', { 
        hasUser: !!user, 
        authLoading, 
        loading: true, 
        hasAnalytics: !!analytics,
        recentReceiptsCount: recentReceipts.length
      });
      
      // Wait for auth to finish loading before checking authentication
      if (authLoading) {
        console.log('📊 Auth still loading, waiting...');
        // Don't set loading to false here - wait for auth to finish
        return;
      }
      
      // Match other tabs: gate on useAuth() user (same session as Home/Documents)
      if (!user) {
        console.warn('📊 No user session, cannot load analytics');
        setReceiptListDisplayLimit(FINANCIALS_LIST_PAGE_SIZE);
        setInvoiceListDisplayLimit(FINANCIALS_LIST_PAGE_SIZE);
        const periodLabel = getPeriodLabel(days, customDateFrom, customDateTo, !!(useCustomFilters && customDateFrom && customDateTo));
        const noAuthData = {
          summary: {
            period: periodLabel,
            period_days: parseInt(days) || 365,
            total_files: 0,
            total_size_mb: 0,
            total_receipts: 0,
            total_spending: 0,
            total_workspaces: 0,
            total_forms: 0,
          },
          receipts: {
            summary: {
              total_receipts: 0,
              total_amount: 0,
              average_amount: 0,
              period_days: parseInt(String(days), 10) || 365,
            },
            categories: [],
            timeline: [],
            payment_methods: [],
            top_businesses: [],
          },
          files: {
            types: [],
            upload_trends: [],
          },
          workspaces: {
            total_workspaces: 0,
            workspace_details: [],
          },
          forms: {
            total_forms: 0,
            total_responses: 0,
            form_details: [],
          },
          recentActivity: [],
        };
        setAnalytics(noAuthData);
        setRecentReceipts([]);
        setRecentInvoices([]);
        setLoading(false);
        return;
      }

      setReceiptListDisplayLimit(FINANCIALS_LIST_PAGE_SIZE);
      setInvoiceListDisplayLimit(FINANCIALS_LIST_PAGE_SIZE);
      
      // Use web endpoints for receipt and invoice analytics
      console.log('📊 Loading analytics from web endpoints...');
      
      // Match web: only use custom date range when BOTH from and to are set; backend requires both
      const hasCustomDateRange = !!(useCustomFilters && customDateFrom && customDateTo);
      const daysParam = hasCustomDateRange ? undefined : (parseInt(days, 10) || 365);
      const dateFrom = hasCustomDateRange ? customDateFrom : undefined;
      const dateTo = hasCustomDateRange ? customDateTo : undefined;
      const search = (useCustomFilters && storeVendorName.trim()) ? storeVendorName.trim() : undefined;
      const receiptCategory = selectedCategory !== 'All' ? selectedCategory : undefined;
      const invoiceCategory = selectedInvoiceCategory !== 'All' ? selectedInvoiceCategory : undefined;
      const filterOptions = {
        amountMin: useCustomFilters ? parseAmountFilter(amountMin) : undefined,
        amountMax: useCustomFilters ? parseAmountFilter(amountMax) : undefined,
        perPage: FINANCIALS_FETCH_PAGE_SIZE,
      };
      const invoiceRequest = apiClient.getInvoiceAnalytics(daysParam, invoiceCategory, dateFrom, dateTo, search, filterOptions);

      // Load receipt analytics from web endpoint
      let receiptAnalytics: any = null;
      try {
        const receiptResponse = await apiClient.getReceiptAnalytics(daysParam, receiptCategory, dateFrom, dateTo, search, filterOptions);
        console.log('📊 Receipt analytics response:', {
          success: receiptResponse?.success,
          hasData: !!receiptResponse?.data,
          dataKeys: receiptResponse?.data ? Object.keys(receiptResponse.data) : [],
          hasOverview: !!receiptResponse?.data?.overview,
          totalReceipts: receiptResponse?.data?.overview?.total_receipts,
          categoriesCount: receiptResponse?.data?.category_distribution?.length || 0,
          hasRecentReceipts: !!receiptResponse?.data?.recent_receipts,
          message: receiptResponse?.message
        });
        if (receiptResponse && receiptResponse.success && receiptResponse.data) {
          // Backend returns: {overview, category_distribution, monthly_spending, recent_receipts, top_businesses}
          // Transform to expected structure: {summary, categories, timeline, payment_methods, top_businesses}
          const totalReceipts = receiptResponse.data.overview?.total_receipts || 0;
          const totalAmount = receiptResponse.data.overview?.total_amount || 0;
          // Calculate average amount if not provided or is 0
          const averageAmount = receiptResponse.data.overview?.average_amount || 
                                (totalReceipts > 0 ? totalAmount / totalReceipts : 0);
          
          receiptAnalytics = {
            summary: {
              total_receipts: totalReceipts,
              total_amount: totalAmount,
              average_amount: averageAmount,
              period_days: parseInt(String(days), 10) || 365,
              recent_30d: receiptResponse.data.overview?.recent_30d || 0,
            },
            categories: receiptResponse.data.category_distribution || [],
            timeline: receiptResponse.data.monthly_spending || [],
            payment_methods: receiptResponse.data.payment_methods || [],
            top_businesses: receiptResponse.data.top_businesses || [],
            recent_receipts: receiptResponse.data.recent_receipts || [],
            size_distribution: receiptResponse.data.size_distribution || [],
          };
          console.log('✅ Receipt analytics transformed:', {
            totalReceipts: receiptAnalytics.summary.total_receipts,
            totalAmount: receiptAnalytics.summary.total_amount,
            categoriesCount: receiptAnalytics.categories.length
          });
        } else if (receiptResponse && !receiptResponse.success) {
          // API returned an error response (not an exception)
          console.warn('❌ Receipt analytics endpoint returned error:', receiptResponse.message);
        }
      } catch (error) {
        console.warn('❌ Receipt analytics endpoint failed with exception:', error);
      }
      
      // Load invoice analytics from web endpoint
      let invoiceAnalytics: any = null;
      try {
        const invoiceResponse = await invoiceRequest;
        if (invoiceResponse && invoiceResponse.success && invoiceResponse.data) {
          invoiceAnalytics = invoiceResponse.data;
          console.log('✅ Invoice analytics loaded from web endpoint');
        } else if (invoiceResponse && !invoiceResponse.success) {
          // API returned an error response (not an exception)
          console.warn('❌ Invoice analytics endpoint returned error:', invoiceResponse.message);
        }
      } catch (error) {
        // This catch block should rarely be hit now since API service returns error response
        console.warn('❌ Invoice analytics endpoint failed with exception:', error);
      }
      
      // Combine receipt and invoice analytics into comprehensive format
      console.log('📊 Building analyticsData with receiptAnalytics:', {
        hasReceiptAnalytics: !!receiptAnalytics,
        hasSummary: !!receiptAnalytics?.summary,
        totalReceipts: receiptAnalytics?.summary?.total_receipts,
        totalAmount: receiptAnalytics?.summary?.total_amount,
        categoriesCount: receiptAnalytics?.categories?.length || 0
      });
      
      const periodLabel = getPeriodLabel(days, customDateFrom, customDateTo, !!(useCustomFilters && customDateFrom && customDateTo));
      const analyticsData: ComprehensiveAnalytics = {
        summary: {
          period: periodLabel,
          period_days: parseInt(days) || 365,
          total_files: 0,
          total_size_mb: 0,
          total_receipts: receiptAnalytics?.summary?.total_receipts || 0,
          total_spending: receiptAnalytics?.summary?.total_amount || 0,
          total_workspaces: 0,
          total_forms: 0,
          total_invoices: invoiceAnalytics?.overview?.total_invoices || 0,
          total_invoice_amount: invoiceAnalytics?.overview?.total_amount || 0,
        },
        receipts: receiptAnalytics || {
          summary: {
            total_receipts: 0,
            total_amount: 0,
            average_amount: 0,
            period_days: parseInt(String(days), 10) || 365,
          },
          categories: [],
          timeline: [],
          payment_methods: [],
          top_businesses: [],
        },
        invoices: invoiceAnalytics || undefined,
        files: {
          types: [],
          upload_trends: [],
        },
        workspaces: {
          total_workspaces: 0,
          workspace_details: [],
        },
        forms: {
          total_forms: 0,
          total_responses: 0,
          form_details: [],
        },
        recentActivity: [],
      };
      
      // Only the newest request may update the screen.
      if (requestId !== analyticsRequestRef.current) return;

      const receiptRows: any[] = receiptAnalytics?.recent_receipts || [];
      const invoiceRows: any[] = invoiceAnalytics?.recent_invoices || [];
      setRecentReceipts(sortFinancialRows(receiptRows, 'receipt'));
      setRecentInvoices(sortFinancialRows(invoiceRows, 'invoice'));
      setFinancialsLoadError(!receiptAnalytics && !invoiceAnalytics);
      setReceiptsLoadError(!receiptAnalytics);

      financialsPagingRef.current = {
        requestId,
        daysParam,
        dateFrom,
        dateTo,
        search,
        receiptCategory,
        invoiceCategory,
        options: filterOptions,
        receiptPage: 1,
        invoicePage: 1,
        receiptTotal: receiptAnalytics?.summary?.total_receipts || 0,
        invoiceTotal: invoiceAnalytics?.overview?.total_invoices || 0,
        loadingReceipts: false,
        loadingInvoices: false,
      };
      setAnalytics(analyticsData);
      console.log('✅ Analytics data set successfully');
      console.log('📊 Final state:', {
        hasAnalytics: !!analyticsData,
        receiptsCount: analyticsData.receipts?.summary?.total_receipts || 0,
        hasTopBusinesses: !!analyticsData.receipts?.top_businesses,
        topBusinessesCount: analyticsData.receipts?.top_businesses?.length || 0,
        hasRecentReceiptsInAnalytics: !!receiptAnalytics?.recent_receipts,
        recentReceiptsInAnalyticsCount: receiptAnalytics?.recent_receipts?.length || 0
      });
      setLoading(false);
      console.log('✅ Loading set to false');
    } catch (error) {
      if (requestId !== analyticsRequestRef.current) return;
      financialsPagingRef.current = null;
      setFinancialsLoadError(true);
      console.error('❌ Failed to load analytics:', error);
      console.error('❌ Error details:', {
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined
      });
      // Show basic data on error
      console.log('📊 API Error - Showing basic data');
      const periodLabel = getPeriodLabel(days, customDateFrom, customDateTo, !!(useCustomFilters && customDateFrom && customDateTo));
      const basicData = {
        summary: {
          period: periodLabel,
          period_days: parseInt(days) || 365,
          total_files: 0,
          total_size_mb: 0,
          total_receipts: 0,
          total_spending: 0,
          total_workspaces: 0,
          total_forms: 0,
        },
        receipts: {
          summary: {
            total_receipts: 0,
            total_amount: 0,
            average_amount: 0,
            period_days: parseInt(String(days), 10) || 365,
          },
          categories: [],
          timeline: [],
          payment_methods: [],
          top_businesses: [],
        },
        files: {
          types: [],
          upload_trends: [],
        },
        workspaces: {
          total_workspaces: 0,
          workspace_details: [],
        },
        forms: {
          total_forms: 0,
          total_responses: 0,
          form_details: [],
        },
        recentActivity: [],
      };
      setAnalytics(basicData);
      setRecentReceipts([]);
      setRecentInvoices([]);
    } finally {
      console.log('🔚 Finally block - setting loading to false');
      if (requestId === analyticsRequestRef.current) setLoading(false);
    }
  }, [
    timePeriod,
    selectedCategory,
    selectedInvoiceCategory,
    useCustomFilters,
    customDateFrom,
    customDateTo,
    storeVendorName,
    amountMin,
    amountMax,
    user,
    authLoading,
  ]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadAnalytics();
    setRefreshing(false);
  };

  const setUploadStateWithTimeout = useCallback(
    (uploading: boolean) => {
      setIsUploading(uploading);
      if (uploading) {
        if (uploadTimeout !== null) clearTimeout(uploadTimeout);
        const timeout = setTimeout(() => {
          setIsUploading(false);
          setUploadTimeout(null);
        }, 30000);
        setUploadTimeout(timeout);
      } else if (uploadTimeout !== null) {
        clearTimeout(uploadTimeout);
        setUploadTimeout(null);
      }
    },
    [uploadTimeout]
  );

  const dismissUploadModal = useCallback(() => {
    uploadSheet.close();
    if (isUploading && !isOpeningPicker) {
      setUploadStateWithTimeout(false);
    }
  }, [isUploading, isOpeningPicker, setUploadStateWithTimeout, uploadSheet]);

  const handleFinancialsUploadFromFiles = useCallback(async () => {
    if (isUploading) return;
    setUploadStateWithTimeout(true);
    setIsOpeningPicker(true);
    uploadSheet.close();
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      const success = await uploadFromDocuments();
      if (success === true) {
        Alert.alert('Success', 'Files uploaded successfully!');
        await loadAnalytics();
      }
    } catch {
      Alert.alert('Error', 'Failed to upload files. Please try again.');
    } finally {
      setUploadStateWithTimeout(false);
      setIsOpeningPicker(false);
    }
  }, [isUploading, uploadFromDocuments, loadAnalytics, setUploadStateWithTimeout, uploadSheet]);

  const handleFinancialsUploadFromCamera = useCallback(() => {
    uploadSheet.close();
    router.push('/scanner');
  }, [router, uploadSheet]);

  const handleFinancialsUploadByLink = useCallback(() => {
    uploadSheet.close();
    router.push('/upload-by-link-code');
  }, [router, uploadSheet]);

  const handleFinancialsUploadFromGallery = useCallback(async () => {
    if (isUploading) return;
    setUploadStateWithTimeout(true);
    setIsOpeningPicker(true);
    uploadSheet.close();
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      const success = await uploadFromGallery();
      if (success === true) {
        Alert.alert('Success', 'Photos uploaded successfully!');
        await loadAnalytics();
      } else if (success === false) {
        Alert.alert('Upload Failed', 'Failed to upload photos. Please try again.');
      }
      // null = cancelled or upload-limit alert already shown
    } catch (error: any) {
      Alert.alert('Error', error?.message || 'Failed to upload photos. Please try again.');
    } finally {
      setUploadStateWithTimeout(false);
      setIsOpeningPicker(false);
    }
  }, [isUploading, uploadFromGallery, loadAnalytics, setUploadStateWithTimeout, uploadSheet]);

  const receiptTotal = Math.max(analytics?.receipts?.summary?.total_receipts || 0, recentReceipts.length);
  const invoiceTotal = Math.max(analytics?.invoices?.overview?.total_invoices || 0, recentInvoices.length);

  const loadMoreFinancials = useCallback(async (kind: 'receipt' | 'invoice') => {
    const isReceipt = kind === 'receipt';
    const rows = isReceipt ? recentReceipts : recentInvoices;
    const limit = isReceipt ? receiptListDisplayLimit : invoiceListDisplayLimit;
    const setLimit = isReceipt ? setReceiptListDisplayLimit : setInvoiceListDisplayLimit;
    const nextLimit = limit + FINANCIALS_LIST_PAGE_SIZE;

    if (nextLimit <= rows.length) {
      setLimit(nextLimit);
      return;
    }
    if (rows.length > limit) setLimit(rows.length);

    const paging = financialsPagingRef.current;
    if (!paging || paging.requestId !== analyticsRequestRef.current) return;
    const total = isReceipt ? paging.receiptTotal : paging.invoiceTotal;
    const busyKey = isReceipt ? 'loadingReceipts' : 'loadingInvoices';
    if (rows.length >= total || paging[busyKey]) return;

    paging[busyKey] = true;
    setLoadingMore(kind);
    try {
      const page = (isReceipt ? paging.receiptPage : paging.invoicePage) + 1;
      const options = { ...paging.options, page };
      const response = isReceipt
        ? await apiClient.getReceiptAnalytics(paging.daysParam, paging.receiptCategory, paging.dateFrom, paging.dateTo, paging.search, options)
        : await apiClient.getInvoiceAnalytics(paging.daysParam, paging.invoiceCategory, paging.dateFrom, paging.dateTo, paging.search, options);
      if (paging.requestId !== analyticsRequestRef.current || !response?.success || !response.data) return;
      const next: any[] = (isReceipt ? response.data.recent_receipts : response.data.recent_invoices) || [];
      if (isReceipt) {
        paging.receiptPage = page;
        if (next.length === 0) paging.receiptTotal = rows.length;
        setRecentReceipts((prev) => appendFinancialRows(prev, next));
      } else {
        paging.invoicePage = page;
        if (next.length === 0) paging.invoiceTotal = rows.length;
        setRecentInvoices((prev) => appendFinancialRows(prev, next));
      }
      setLimit(Math.min(nextLimit, rows.length + next.length));
    } finally {
      paging[busyKey] = false;
      setLoadingMore(null);
    }
  }, [recentReceipts, recentInvoices, receiptListDisplayLimit, invoiceListDisplayLimit]);

  const handleFinancialsScroll = useCallback((event: any) => {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent || {};
    if (!layoutMeasurement || !contentOffset || !contentSize) return;

    const distanceFromBottom =
      contentSize.height - (layoutMeasurement.height + contentOffset.y);
    if (distanceFromBottom > FINANCIALS_AUTO_LOAD_THRESHOLD_PX) return;

    // Throttle to avoid multiple increments for the same momentum frame.
    const now = Date.now();
    if (now - lastAutoLoadAtRef.current < 400) return;

    if (activeTab === 'receipts') {
      if (receiptTotal > receiptListDisplayLimit) {
        lastAutoLoadAtRef.current = now;
        void loadMoreFinancials('receipt');
      }
      return;
    }

    if (invoiceTotal > invoiceListDisplayLimit) {
      lastAutoLoadAtRef.current = now;
      void loadMoreFinancials('invoice');
    }
  }, [
    activeTab,
    receiptTotal,
    invoiceTotal,
    loadMoreFinancials,
    receiptListDisplayLimit,
    invoiceListDisplayLimit,
  ]);
  
  // Receipt categories (must match backend validation)
  const receiptCategories = [
    'Uncategorized',
    'Advertising',
    'Supplies',
    'Professional Services',
    'Personal',
    'Rent and Lease',
    'Education and Training',
    'Cars and Truck',
    'Travel',
    'Office Expenses',
    'Meals and Entertainment',
    'Contractors',
    'Employee Benefit',
    'Banking',
    'Other Expenses'
  ];
  
  const handleCategorizeReceipt = (receipt: any) => {
    setSelectedReceipt(receipt);
    setShowCategoryModal(true);
  };

  const handleOpenEdit = (item: any, type: 'receipt' | 'invoice') => {
    setEditItem(item);
    setEditType(type);
    setShowEditModal(true);
  };

  const handleCloseEdit = () => {
    setShowEditModal(false);
    setEditItem(null);
  };

  const handleSelectCategory = async (category: string) => {
    if (!selectedReceipt) return;
    const fileId = getFileId(selectedReceipt);
    if (fileId == null) {
      Alert.alert('Error', 'Cannot categorize: file ID not found.');
      return;
    }
    setCategorizingReceipt(true);
    try {
      const response = await apiClient.categorizeReceipt(fileId, category);
      if (response.success) {
        Alert.alert('Success', `Receipt categorized as "${category}"`);
        // Update the receipt in the local state
        setRecentReceipts(prev => prev.map(r => 
          getFileId(r) === fileId ? { ...r, category } : r
        ));
        setShowCategoryModal(false);
        setSelectedReceipt(null);
        void loadAnalytics();
      } else {
        Alert.alert('Error', response.message || 'Failed to categorize receipt');
      }
    } catch (error) {
      console.error('Error categorizing receipt:', error);
      Alert.alert('Error', 'Failed to categorize receipt');
    } finally {
      setCategorizingReceipt(false);
    }
  };
  
  // Invoice payment statuses (must match backend validation)
  const paymentStatuses = [
    'Paid',
    'Unpaid',
    'Partial'
  ];
  
  const handleUpdatePaymentStatus = (invoice: any) => {
    setSelectedInvoice(invoice);
    setShowPaymentStatusModal(true);
  };
  
  const handleSelectPaymentStatus = async (paymentStatus: string) => {
    if (!selectedInvoice) return;
    
    setUpdatingPaymentStatus(true);
    try {
      // The invoice object from recent_invoices has a file ID
      // The new endpoint /api/v1/web/files/{file_id}/payment-status accepts file ID
      const fileId = getFileId(selectedInvoice);
      
      console.log('💳 Updating payment status:', {
        fileId,
        paymentStatus,
        invoiceObject: selectedInvoice,
      });
      
      if (fileId == null) {
        Alert.alert('Error', 'File ID not found. Cannot update payment status.');
        setUpdatingPaymentStatus(false);
        return;
      }
      
      const response = await apiClient.updateInvoicePaymentStatus(fileId, paymentStatus);
      if (response.success) {
        Alert.alert('Success', `Invoice payment status updated to "${paymentStatus}"`);
        // Update the invoice in the local state
        setRecentInvoices(prev => prev.map(inv => {
          if (getFileId(inv) === fileId) {
            const updated = { ...inv };
            updated.payment_status = paymentStatus;
            if (updated.json_data) {
              updated.json_data.payment_status = paymentStatus.toLowerCase();
            } else {
              updated.json_data = { payment_status: paymentStatus.toLowerCase() };
            }
            return updated;
          }
          return inv;
        }));
        setShowPaymentStatusModal(false);
        setSelectedInvoice(null);
        // Reload analytics to get updated data
        loadAnalytics();
      } else {
        // Show error message
        const errorMsg = response.message || 'Failed to update payment status';
        Alert.alert('Error', errorMsg);
      }
    } catch (error) {
      console.error('Error updating payment status:', error);
      Alert.alert('Error', 'Failed to update payment status');
    } finally {
      setUpdatingPaymentStatus(false);
    }
  };

  /** Send/export the downloaded report file. Not an access change. */
  const handleShareReport = async () => {
    try {
      const reportType = activeTab === 'receipts' ? 'receipts' : 'invoices';
      console.log(`📊 Sharing ${reportType} report...`);

      // Get cache directory
      const cacheDir = FileSystem.cacheDirectory || FileSystem.documentDirectory;
      if (!cacheDir) {
        throw new Error('Unable to access file system directories');
      }

      // Same JSON body shape as web `analysis.tsx` (handleDownloadReceiptReport / handleDownloadInvoiceReport).
      const hasCustomDateRange = useCustomFilters && !!customDateFrom && !!customDateTo;
      const daysParsed = parseInt(timePeriod, 10);
      const body: WebAnalysisDownloadReportBody = {
        category: reportType === 'receipts' ? selectedCategory : selectedInvoiceCategory,
        days: hasCustomDateRange ? null : Number.isNaN(daysParsed) ? 365 : daysParsed,
        date_from: hasCustomDateRange ? customDateFrom : null,
        date_to: hasCustomDateRange ? customDateTo : null,
        search: (useCustomFilters && storeVendorName.trim()) || null,
        amount_min: (useCustomFilters ? parseAmountFilter(amountMin) : undefined) ?? null,
        amount_max: (useCustomFilters ? parseAmountFilter(amountMax) : undefined) ?? null,
      };

      console.log(`📊 POST /api/v1/web/analysis/${reportType}/download-report`, body);

      const { arrayBuffer, filename: headerFilename } = await apiClient.postWebAnalysisDownloadReport(
        reportType,
        body
      );

      const dateStr = new Date().toISOString().split('T')[0];
      const defaultBase = reportType === 'receipts' ? 'Receipt_Report' : 'Invoice_Report';
      const safeName = (headerFilename || `${defaultBase}_${dateStr}.docx`).replace(/[/\\?%*:|"<>]/g, '_');
      const fileUri = `${cacheDir}${safeName}`;

      const bytes = new Uint8Array(arrayBuffer);
      const base64Data =
        typeof Buffer !== 'undefined'
          ? Buffer.from(bytes).toString('base64')
          : (() => {
              const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
              let binary = '';
              for (let i = 0; i < bytes.length; i++) {
                binary += String.fromCharCode(bytes[i]);
              }
              let result = '';
              let i = 0;
              while (i < binary.length) {
                const a = binary.charCodeAt(i++);
                const b = i < binary.length ? binary.charCodeAt(i++) : 0;
                const c = i < binary.length ? binary.charCodeAt(i++) : 0;
                const bitmap = (a << 16) | (b << 8) | c;
                result +=
                  chars.charAt((bitmap >> 18) & 63) +
                  chars.charAt((bitmap >> 12) & 63) +
                  (i - 2 < binary.length ? chars.charAt((bitmap >> 6) & 63) : '=') +
                  (i - 1 < binary.length ? chars.charAt(bitmap & 63) : '=');
              }
              return result;
            })();

      await FileSystem.writeAsStringAsync(fileUri, base64Data, {
        encoding: FileSystem.EncodingType.Base64,
      });

      console.log(`📊 Report file saved to: ${fileUri}`);

      // Check if sharing is available
      const isAvailable = await Sharing.isAvailableAsync();

      if (isAvailable) {
        // Share the file (docx MIME type)
        await Sharing.shareAsync(fileUri, {
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          dialogTitle: `Share ${reportType.charAt(0).toUpperCase() + reportType.slice(1)} Report`,
        });
        console.log(`📊 ${reportType} report shared successfully`);
      } else {
        Alert.alert('Share Not Available', 'File sharing is not available on this device.');
      }

      // Clean up file after a delay
      setTimeout(async () => {
        try {
          const fileInfo = await FileSystem.getInfoAsync(fileUri);
          if (fileInfo.exists) {
            await FileSystem.deleteAsync(fileUri, { idempotent: true });
            console.log('📊 Cleaned up report file');
          }
        } catch (error) {
          console.warn('📊 Failed to clean up report file:', error);
        }
      }, 60000); // Delete after 1 minute

    } catch (error: any) {
      console.error(`📊 Error sharing ${activeTab} report:`, error);
      Alert.alert(
        'Share Failed',
        error.message || `Failed to share ${activeTab} report. Please try again.`
      );
    }
  };

  // Loads on focus and whenever loadAnalytics changes (auth or any filter).
  // Use useFocusEffect instead of useEffect to ensure data reloads when screen comes into focus
  // This is critical for Android where useEffect may not re-run when navigating to the screen
  useFocusEffect(
    useCallback(() => {
      console.log('📊 AnalyticsDashboard useFocusEffect triggered', { hasUser: !!user, authLoading, user: user?.username, platform: Platform.OS });
      // Wait for authentication to finish loading before attempting to load analytics
      if (authLoading) {
        console.log('📊 Auth still loading, waiting...');
        return;
      }
      // Once auth has finished loading, load analytics (whether authenticated or not)
      loadAnalytics();
    }, [user, authLoading, loadAnalytics])
  );

  const isReceipts = activeTab === 'receipts';
  const activeCategory = isReceipts ? selectedCategory : selectedInvoiceCategory;
  const setActiveCategory = isReceipts ? setSelectedCategory : setSelectedInvoiceCategory;
  const hasCustomRange = !!(useCustomFilters && customDateFrom && customDateTo);
  const hasAdvanced = useCustomFilters && !!(hasCustomRange || amountMin || amountMax || storeVendorName.trim());
  const periodLabel = getPeriodLabel(timePeriod, customDateFrom, customDateTo, hasCustomRange);
  const periodPhrase = hasCustomRange ? periodLabel : periodLabel.replace('last ', 'Last ').replace(/(\d+)d$/, '$1 days').replace('1yr', '12 months');

  const clearAdvancedFilters = () => {
    setCustomDateFrom('');
    setCustomDateTo('');
    setAmountMin('');
    setAmountMax('');
    setStoreVendorName('');
    setUseCustomFilters(false);
  };

  const selectPeriod = (days: string) => {
    setTimePeriod(days);
    if (customDateFrom || customDateTo) {
      setCustomDateFrom('');
      setCustomDateTo('');
      if (!amountMin && !amountMax && !storeVendorName.trim()) setUseCustomFilters(false);
    }
  };

  const applyAdvancedFilters = () => {
    Keyboard.dismiss();
    let from = draftCustomDateFrom;
    let to = draftCustomDateTo;
    if (from && !to) to = formatDateLocal(new Date());
    if (to && !from) {
      const start = parseLocalDateString(to) ?? new Date();
      start.setFullYear(start.getFullYear() - 1);
      from = formatDateLocal(start);
    }
    if (from && to && from > to) [from, to] = [to, from];
    const min = draftAmountMin.trim();
    const max = draftAmountMax.trim();
    const name = draftStoreVendorName.trim();
    setCustomDateFrom(from);
    setCustomDateTo(to);
    setAmountMin(min);
    setAmountMax(max);
    setStoreVendorName(name);
    setUseCustomFilters(!!(from || min || max || name));
    setShowAdvancedFilterModal(false);
  };

  const openDatePicker = (which: 'from' | 'to') => {
    datePickerEditingDraftRef.current = which;
    const raw = which === 'from' ? draftCustomDateFrom : draftCustomDateTo;
    const parsed = parseLocalDateString(raw);
    if (which === 'from') {
      if (parsed) setDateFromPickerValue(parsed);
    } else {
      const min = parseLocalDateString(draftCustomDateFrom);
      const next = parsed ?? dateToPickerValue;
      setDateToPickerValue(min && next < min ? min : next);
    }
    const show = which === 'from' ? setShowDateFromPicker : setShowDateToPicker;
    if (Platform.OS === 'ios') {
      (which === 'from' ? fromPickerForDraftRef : toPickerForDraftRef).current = true;
      setReopenAdvancedFilterAfterDatePicker(true);
      setShowAdvancedFilterModal(false);
      setTimeout(() => show(true), 350);
    } else {
      show(true);
    }
  };

  const runRowAction = (action: () => void) => {
    setRowActions(null);
    // Let the action sheet close before presenting the next one.
    setTimeout(action, Platform.OS === 'ios' ? 350 : 150);
  };

  const header = (
    <View style={[styles.header, { backgroundColor: colors.headerBackground, borderBottomColor: colors.border }]}>
      <AppBackButton />
      <AppHeaderTitle>Financials</AppHeaderTitle>
      {!analytics || authLoading ? <View style={{ width: 40 }} /> : (
      <View style={styles.headerActions}>
        <TouchableOpacity
          style={styles.headerButton}
          onPress={() => uploadSheet.open()}
          accessibilityLabel="Upload document"
          accessibilityRole="button"
        >
          <AppHeaderIcon name="cloud-upload-outline" color={colors.primary} />
        </TouchableOpacity>
        <FeedbackTouchable
          onPress={handleShareReport}
          style={styles.headerButton}
          spinnerColor={colors.primary}
          accessibilityLabel="Share report"
        >
          <AppHeaderIcon name="share-outline" color={colors.primary} />
        </FeedbackTouchable>
      </View>
      )}
    </View>
  );

  if (authLoading || !analytics) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        {header}
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            {authLoading ? 'Checking authentication...' : 'Loading financials...'}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  const receipts = analytics.receipts;
  const invoices = analytics.invoices;
  const receiptCategoriesData = (receipts?.categories || []).filter((c) => c.total_amount > 0);
  const invoiceCategoriesData = (invoices?.category_distribution || []).filter((c) => c.total_amount > 0);
  const categoryColor = (name: string) => {
    const list = isReceipts ? receiptCategoriesData : invoiceCategoriesData;
    const idx = list.findIndex((c) => c.category === name);
    return CHART_COLORS[(idx < 0 ? list.length : idx) % CHART_COLORS.length];
  };
  const toBreakdown = (list: { category: string; count: number; total_amount: number }[]): BreakdownItem[] =>
    list.map((c, i) => ({
      key: c.category,
      label: c.category,
      amount: c.total_amount,
      count: c.count,
      color: CHART_COLORS[i % CHART_COLORS.length],
    }));

  const filterOptions = (() => {
    const seen = (isReceipts ? receiptCategoriesData : invoiceCategoriesData).map((c) => c.category);
    const extra = [...seen, activeCategory].filter((c) => c && c !== 'All' && !receiptCategories.includes(c));
    return ['All', ...new Set(extra), ...receiptCategories];
  })();

  const emptyFor = (noun: 'receipts' | 'invoices') => {
    const filtered = activeCategory !== 'All' || hasAdvanced;
    return (
      <FinancialCard>
        <EmptyState
          icon={noun === 'receipts' ? 'receipt-outline' : 'document-text-outline'}
          title={`No ${noun} found`}
          body={
            filtered
              ? `Nothing matches these filters for ${periodPhrase.toLowerCase()}.`
              : `There are no ${noun} for ${periodPhrase.toLowerCase()}.`
          }
          actionLabel={filtered ? 'Clear filters' : timePeriod !== '365' ? 'Show last 12 months' : 'Upload a document'}
          onAction={() => {
            if (filtered) {
              setActiveCategory('All');
              clearAdvancedFilters();
            } else if (timePeriod !== '365') {
              selectPeriod('365');
            } else {
              uploadSheet.open();
            }
          }}
        />
      </FinancialCard>
    );
  };

  const renderReceipts = () => {
    if (receiptsLoadError) {
      return (
        <FinancialCard>
          <EmptyState
            icon="cloud-offline-outline"
            title="Couldn't load receipts"
            body="Check your connection and try again."
            actionLabel="Try again"
            onAction={() => void loadAnalytics()}
          />
        </FinancialCard>
      );
    }
    if (receiptTotal === 0) return emptyFor('receipts');
    const summary = receipts.summary;
    const avg = summary.average_amount || (receiptTotal ? summary.total_amount / receiptTotal : 0);
    const stores = (receipts.top_businesses || []).map((b) => ({
      name: b.business_name || b.business || 'Unknown',
      amount: b.total_amount,
      count: b.count,
    }));
    const sizes = receiptSizeBuckets(receipts.size_distribution);
    const rows = recentReceipts.slice(0, receiptListDisplayLimit);
    return (
      <>
        <SummaryHero
          label="Total spent"
          amount={summary.total_amount}
          caption={periodPhrase}
          stats={[
            { label: 'Receipts', value: String(receiptTotal) },
            { label: 'Average', value: formatMoney(avg) },
          ]}
        />
        {(receipts.timeline || []).length > 0 ? (
          <FinancialCard title="Spending over time">
            <TrendChart data={receipts.timeline} noun="receipt" />
          </FinancialCard>
        ) : null}
        {receiptCategoriesData.length > 0 ? (
          <FinancialCard title="Categories" subtitle={activeCategory === 'All' ? 'Tap a category to filter' : undefined}>
            <BreakdownList
              items={toBreakdown(receiptCategoriesData)}
              noun="receipt"
              onSelect={activeCategory === 'All' ? (i) => setSelectedCategory(i.key) : undefined}
            />
          </FinancialCard>
        ) : null}
        {stores.length > 0 ? (
          <FinancialCard title="Top stores">
            <RankedList items={stores} noun="receipt" />
          </FinancialCard>
        ) : null}
        {sizes.length > 0 ? (
          <FinancialCard title="Receipt sizes">
            <BucketGrid
              items={sizes.map((b, i) => ({
                label: `$${b.range}`,
                amount: b.total,
                count: b.count,
                color: CHART_COLORS[i % CHART_COLORS.length],
              }))}
            />
          </FinancialCard>
        ) : null}
        <FinancialCard title="Receipts" subtitle={`${receiptTotal} total`} flush>
          {rows.map((receipt, index) => {
            const category = receipt.category || receipt.json_data?.category || receipt.receipt_category || 'Uncategorized';
            const title = getReceiptListTitle(receipt, index);
            return (
              <FinancialRow
                key={`receipt-${getFileId(receipt) ?? index}`}
                title={title}
                meta={`${formatFinancialRowDate(receipt, 'receipt')} · ${category}`}
                amount={financialAmount(receipt)}
                color={categoryColor(category)}
                last={index === rows.length - 1}
                onPress={() => handleOpenEdit(receipt, 'receipt')}
                onMore={() => setRowActions({ item: receipt, kind: 'receipt', title })}
              />
            );
          })}
          {receiptTotal > receiptListDisplayLimit ? (
            <LoadMoreRow
              remaining={receiptTotal - receiptListDisplayLimit}
              loading={loadingMore === 'receipt'}
              onPress={() => void loadMoreFinancials('receipt')}
            />
          ) : null}
        </FinancialCard>
      </>
    );
  };

  const renderInvoices = () => {
    if (!invoices?.overview) {
      return (
        <FinancialCard>
          <EmptyState
            icon="cloud-offline-outline"
            title="Couldn't load invoices"
            body="Check your connection and try again."
            actionLabel="Try again"
            onAction={() => void loadAnalytics()}
          />
        </FinancialCard>
      );
    }
    if (invoiceTotal === 0) return emptyFor('invoices');
    const o = invoices.overview;
    const payments = (invoices.payment_distribution || []).filter((p) => p.count > 0);
    const vendors = (invoices.top_vendors || []).map((v) => ({
      name: v.vendor_name || 'Unknown',
      amount: v.total_amount,
      count: v.count,
    }));
    const aging = (['0-30', '31-60', '61-90', '90+'] as const).map((key, i) => ({
      label: `${key} days`,
      amount: invoices.aging_buckets?.[key]?.amount || 0,
      count: invoices.aging_buckets?.[key]?.count || 0,
      color: ['#10b981', '#f59e0b', '#f97316', '#ef4444'][i],
    }));
    const rows = recentInvoices.slice(0, invoiceListDisplayLimit);
    return (
      <>
        <SummaryHero
          label="Total invoiced"
          amount={o.total_amount}
          caption={`${invoiceTotal} invoice${invoiceTotal === 1 ? '' : 's'} · ${periodPhrase}`}
          stats={[
            { label: 'Paid', value: formatMoney(o.paid_amount), detail: `${o.paid_count} paid`, tone: '#34d399' },
            { label: 'Unpaid', value: formatMoney(o.unpaid_amount), detail: `${o.unpaid_count} unpaid`, tone: '#fca5a5' },
            { label: 'Overdue', value: formatMoney(o.overdue_amount), detail: `${o.overdue_count} overdue`, tone: '#fcd34d' },
          ]}
        />
        {payments.length > 0 ? (
          <FinancialCard title="Payment status">
            <BreakdownList
              items={payments.map((p) => ({
                key: p.status,
                label: p.status,
                amount: p.total_amount,
                count: p.count,
                color: STATUS_COLORS[p.status] || CHART_COLORS[3],
              }))}
              noun="invoice"
            />
          </FinancialCard>
        ) : null}
        {aging.some((a) => a.count > 0) ? (
          <FinancialCard title="Outstanding by age" subtitle="Unpaid invoices grouped by invoice date">
            <BucketGrid items={aging} />
          </FinancialCard>
        ) : null}
        {(invoices.monthly_trends || []).length > 0 ? (
          <FinancialCard title="Invoices over time">
            <TrendChart data={invoices.monthly_trends} noun="invoice" />
          </FinancialCard>
        ) : null}
        {vendors.length > 0 ? (
          <FinancialCard title="Top vendors">
            <RankedList items={vendors} noun="invoice" />
          </FinancialCard>
        ) : null}
        {invoiceCategoriesData.length > 0 ? (
          <FinancialCard title="Categories" subtitle={activeCategory === 'All' ? 'Tap a category to filter' : undefined}>
            <BreakdownList
              items={toBreakdown(invoiceCategoriesData)}
              noun="invoice"
              onSelect={activeCategory === 'All' ? (i) => setSelectedInvoiceCategory(i.key) : undefined}
            />
          </FinancialCard>
        ) : null}
        <FinancialCard title="Invoices" subtitle={`${invoiceTotal} total`} flush>
          {rows.map((invoice, index) => {
            const title = getInvoiceListTitle(invoice, index);
            const status = isInvoiceOverdue(invoice) ? 'Overdue' : paymentStatusOf(invoice);
            const number = strTrim(invoice.invoice_number);
            return (
              <FinancialRow
                key={`invoice-${getFileId(invoice) ?? index}`}
                title={title}
                meta={`${formatFinancialRowDate(invoice, 'invoice')}${number ? ` · #${number}` : ''}`}
                amount={financialAmount(invoice)}
                badge={{ label: status, color: STATUS_COLORS[status] }}
                color={categoryColor(invoice.category || 'Uncategorized')}
                last={index === rows.length - 1}
                onPress={() => handleOpenEdit(invoice, 'invoice')}
                onMore={() => setRowActions({ item: invoice, kind: 'invoice', title })}
              />
            );
          })}
          {invoiceTotal > invoiceListDisplayLimit ? (
            <LoadMoreRow
              remaining={invoiceTotal - invoiceListDisplayLimit}
              loading={loadingMore === 'invoice'}
              onPress={() => void loadMoreFinancials('invoice')}
            />
          ) : null}
        </FinancialCard>
      </>
    );
  };

  const inputColors = { backgroundColor: colors.inputBackground, borderColor: colors.border, color: colors.text };
  const dateField = (which: 'from' | 'to', value: string) => {
    const d = parseLocalDateString(value);
    return (
      <View style={{ flex: 1 }}>
        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>{which === 'from' ? 'From' : 'To'}</Text>
        <TouchableOpacity
          style={[styles.field, styles.dateField, inputColors]}
          onPress={() => openDatePicker(which)}
          accessibilityRole="button"
        >
          <Text style={{ color: d ? colors.text : colors.textLight, fontSize: 14 }} numberOfLines={1}>
            {d ? d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : 'Any date'}
          </Text>
          <Ionicons name="calendar-outline" size={17} color={colors.textSecondary} />
        </TouchableOpacity>
      </View>
    );
  };

  const amountChip = amountMin && amountMax ? `$${amountMin}–$${amountMax}` : amountMin ? `Over $${amountMin}` : `Under $${amountMax}`;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      {header}
      <View style={[styles.toolbar, { backgroundColor: colors.headerBackground, borderBottomColor: colors.border }]}>
        <SegmentedControl
          options={[
            { value: 'receipts', label: 'Receipts', icon: 'receipt-outline' },
            { value: 'invoices', label: 'Invoices', icon: 'document-text-outline' },
          ]}
          value={activeTab}
          onChange={setActiveTab}
        />
      </View>
      <View style={[styles.progress, { backgroundColor: loading && !refreshing ? colors.tint : 'transparent' }]} />

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingBottom: listBottomPad + 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
        showsVerticalScrollIndicator={false}
        onScroll={handleFinancialsScroll}
        scrollEventThrottle={32}
      >
        <View style={styles.periodRow}>
          <View style={{ flex: 1 }}>
            <SegmentedControl
              compact
              options={[
                { value: '7', label: '7D' },
                { value: '30', label: '30D' },
                { value: '90', label: '90D' },
                { value: '365', label: '1Y' },
              ]}
              value={hasCustomRange ? null : timePeriod}
              onChange={selectPeriod}
            />
          </View>
          <TouchableOpacity
            style={[
              styles.filterButton,
              { backgroundColor: hasAdvanced ? colors.primary : colors.card, borderColor: hasAdvanced ? colors.primary : colors.border },
            ]}
            onPress={() => setShowAdvancedFilterModal(true)}
            accessibilityRole="button"
            accessibilityLabel="More filters"
          >
            <Ionicons name="options-outline" size={19} color={hasAdvanced ? '#fff' : colors.text} />
          </TouchableOpacity>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          <FilterChip
            icon="pricetag-outline"
            label={activeCategory === 'All' ? 'All categories' : activeCategory}
            active={activeCategory !== 'All'}
            onPress={() => setShowCategoryFilterModal(true)}
            onClear={activeCategory !== 'All' ? () => setActiveCategory('All') : undefined}
          />
          {hasCustomRange ? (
            <FilterChip
              icon="calendar-outline"
              label={periodLabel}
              active
              onPress={() => setShowAdvancedFilterModal(true)}
              onClear={() => selectPeriod(timePeriod)}
            />
          ) : null}
          {useCustomFilters && (amountMin || amountMax) ? (
            <FilterChip
              icon="cash-outline"
              label={amountChip}
              active
              onPress={() => setShowAdvancedFilterModal(true)}
              onClear={() => {
                setAmountMin('');
                setAmountMax('');
              }}
            />
          ) : null}
          {useCustomFilters && storeVendorName.trim() ? (
            <FilterChip
              icon="search-outline"
              label={storeVendorName}
              active
              onPress={() => setShowAdvancedFilterModal(true)}
              onClear={() => setStoreVendorName('')}
            />
          ) : null}
        </ScrollView>

        <View style={{ opacity: loading && !refreshing ? 0.55 : 1 }} pointerEvents={loading && !refreshing ? 'none' : 'auto'}>
          {financialsLoadError ? (
            <FinancialCard>
              <EmptyState
                icon="cloud-offline-outline"
                title="Couldn't load financials"
                body="Check your connection and try again."
                actionLabel="Try again"
                onAction={() => void loadAnalytics()}
              />
            </FinancialCard>
          ) : isReceipts ? (
            renderReceipts()
          ) : (
            renderInvoices()
          )}
        </View>
      </ScrollView>

      {showDocumentViewer && selectedFileForView && (
        <DocumentViewer
          fileId={selectedFileForView.fileId}
          fileName={selectedFileForView.fileName}
          fileType={selectedFileForView.fileType}
          fileCategory={selectedFileForView.fileCategory}
          onClose={() => {
            setShowDocumentViewer(false);
            setSelectedFileForView(null);
          }}
        />
      )}

      <AdaptiveListPickerModal
        visible={!!rowActions}
        onClose={() => setRowActions(null)}
        title={rowActions?.title || 'Actions'}
        itemCount={3}
      >
        {rowActions ? (
          <>
            <ActionItem icon="eye-outline" label="View document" onPress={() => runRowAction(() => openFileInViewer(rowActions.item))} />
            <ActionItem
              icon="create-outline"
              label={`Edit ${rowActions.kind}`}
              onPress={() => runRowAction(() => handleOpenEdit(rowActions.item, rowActions.kind))}
            />
            {rowActions.kind === 'receipt' ? (
              <ActionItem
                icon="pricetag-outline"
                label="Change category"
                onPress={() => runRowAction(() => handleCategorizeReceipt(rowActions.item))}
              />
            ) : (
              <ActionItem
                icon="card-outline"
                label="Update payment status"
                onPress={() => runRowAction(() => handleUpdatePaymentStatus(rowActions.item))}
              />
            )}
          </>
        ) : null}
      </AdaptiveListPickerModal>

      <AdaptiveListPickerModal
        visible={showCategoryFilterModal}
        onClose={() => setShowCategoryFilterModal(false)}
        title="Filter by category"
        itemCount={filterOptions.length}
      >
        {filterOptions.map((category) => (
          <TouchableOpacity
            key={category}
            style={[styles.pickerItem, { borderBottomColor: colors.border }]}
            onPress={() => {
              setActiveCategory(category);
              setShowCategoryFilterModal(false);
            }}
          >
            <Text style={[styles.pickerText, { color: activeCategory === category ? colors.tint : colors.text }]}>
              {category === 'All' ? 'All categories' : category}
            </Text>
            {activeCategory === category && <Ionicons name="checkmark" size={20} color={colors.tint} />}
          </TouchableOpacity>
        ))}
      </AdaptiveListPickerModal>

      <AdaptiveListPickerModal
        visible={showCategoryModal}
        onClose={() => setShowCategoryModal(false)}
        title="Select category"
        itemCount={receiptCategories.length}
        footer={
          categorizingReceipt ? (
            <View style={styles.modalLoading}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : null
        }
      >
        {receiptCategories.map((category) => (
          <FeedbackTouchable
            key={category}
            style={[styles.pickerItem, { borderBottomColor: colors.border }]}
            onPress={() => handleSelectCategory(category)}
            disabled={categorizingReceipt}
            loading={categorizingReceipt}
            spinnerColor={colors.primary}
            replaceWithSpinner={false}
          >
            <Text style={[styles.pickerText, { color: colors.text }]}>{category}</Text>
            <Ionicons
              name={selectedReceipt?.category === category ? 'checkmark' : 'chevron-forward'}
              size={20}
              color={selectedReceipt?.category === category ? colors.tint : colors.textLight}
            />
          </FeedbackTouchable>
        ))}
      </AdaptiveListPickerModal>

      <ReceiptEditSheet
        visible={showEditModal}
        fileId={getFileId(editItem)}
        fileKind={editType}
        onClose={handleCloseEdit}
        onSaved={() => {
          void loadAnalytics();
        }}
      />

      <AdaptiveListPickerModal
        visible={showPaymentStatusModal}
        onClose={() => setShowPaymentStatusModal(false)}
        title="Update payment status"
        itemCount={paymentStatuses.length}
        footer={
          updatingPaymentStatus ? (
            <View style={styles.modalLoading}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : null
        }
      >
        {paymentStatuses.map((status) => (
          <FeedbackTouchable
            key={status}
            style={[styles.pickerItem, { borderBottomColor: colors.border }]}
            onPress={() => handleSelectPaymentStatus(status)}
            disabled={updatingPaymentStatus}
            loading={updatingPaymentStatus}
            spinnerColor={colors.primary}
            replaceWithSpinner={false}
          >
            <View style={styles.statusOption}>
              <View style={[styles.statusDot, { backgroundColor: STATUS_COLORS[status] }]} />
              <Text style={[styles.pickerText, { color: colors.text }]}>{status}</Text>
            </View>
            <Ionicons
              name={selectedInvoice && paymentStatusOf(selectedInvoice) === status ? 'checkmark' : 'chevron-forward'}
              size={20}
              color={selectedInvoice && paymentStatusOf(selectedInvoice) === status ? colors.tint : colors.textLight}
            />
          </FeedbackTouchable>
        ))}
      </AdaptiveListPickerModal>

      <MinimizableBottomSheet
        visible={showAdvancedFilterModal}
        onClose={() => {
          Keyboard.dismiss();
          setShowAdvancedFilterModal(false);
        }}
        title="Filters"
        heightRatio={0.75}
      >
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior="padding"
          keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 24}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.filterContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.filterSection}>
              <Text style={[styles.filterTitle, { color: colors.text }]}>{isReceipts ? 'Store' : 'Vendor'}</Text>
              <TextInput
                style={[styles.field, inputColors]}
                placeholder={isReceipts ? 'Search by store name' : 'Search by vendor name'}
                value={draftStoreVendorName}
                onChangeText={setDraftStoreVendorName}
                placeholderTextColor={colors.textLight}
                returnKeyType="done"
              />
            </View>

            <View style={styles.filterSection}>
              <View style={styles.filterTitleRow}>
                <Text style={[styles.filterTitle, { color: colors.text }]}>Custom date range</Text>
                {draftCustomDateFrom || draftCustomDateTo ? (
                  <TouchableOpacity
                    onPress={() => {
                      setDraftCustomDateFrom('');
                      setDraftCustomDateTo('');
                    }}
                    hitSlop={8}
                  >
                    <Text style={{ color: colors.tint, fontWeight: '600' }}>Clear</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <View style={styles.fieldRow}>
                {dateField('from', draftCustomDateFrom)}
                {dateField('to', draftCustomDateTo)}
              </View>
            </View>

            <View style={styles.filterSection}>
              <Text style={[styles.filterTitle, { color: colors.text }]}>Amount</Text>
              <View style={styles.fieldRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Minimum</Text>
                  <TextInput
                    style={[styles.field, inputColors]}
                    placeholder="$0"
                    value={draftAmountMin}
                    onChangeText={setDraftAmountMin}
                    keyboardType="decimal-pad"
                    placeholderTextColor={colors.textLight}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Maximum</Text>
                  <TextInput
                    style={[styles.field, inputColors]}
                    placeholder="No limit"
                    value={draftAmountMax}
                    onChangeText={setDraftAmountMax}
                    keyboardType="decimal-pad"
                    placeholderTextColor={colors.textLight}
                  />
                </View>
              </View>
            </View>

            <View style={styles.filterActions}>
              <TouchableOpacity
                style={[styles.sheetButton, { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 }]}
                onPress={() => {
                  Keyboard.dismiss();
                  clearAdvancedFilters();
                  setShowAdvancedFilterModal(false);
                }}
              >
                <Text style={[styles.sheetButtonText, { color: colors.text }]}>Reset</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.sheetButton, { backgroundColor: colors.primary }]} onPress={applyAdvancedFilters}>
                <Text style={[styles.sheetButtonText, { color: '#fff' }]}>Apply filters</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </MinimizableBottomSheet>

      {showDateFromPicker && Platform.OS === 'ios' && (
        <MinimizableBottomSheet
          visible={showDateFromPicker}
          onClose={() => {
            fromPickerForDraftRef.current = false;
            datePickerEditingDraftRef.current = null;
            setShowDateFromPicker(false);
            if (reopenAdvancedFilterAfterDatePicker) {
              setReopenAdvancedFilterAfterDatePicker(false);
              setTimeout(() => setShowAdvancedFilterModal(true), 100);
            }
          }}
          title="Select date"
          sheetHeight={320}
          headerRight={() => (
            <TouchableOpacity onPress={handleDateFromPickerDone}>
              <Text style={[styles.doneButton, { color: colors.tint }]}>Done</Text>
            </TouchableOpacity>
          )}
        >
          <View style={[styles.pickerModalContent, { backgroundColor: colors.card }]}>
            <DateTimePicker
              value={getValidDate(dateFromPickerValue)}
              mode="date"
              display="spinner"
              onChange={handleDateFromChange}
              minimumDate={filterDateMin}
              maximumDate={filterDateMax}
              style={styles.pickerModalDatePicker}
              textColor={colors.text}
              accentColor={colors.primary}
            />
          </View>
        </MinimizableBottomSheet>
      )}
      {/* From Date - Android: Native calendar */}
      {showDateFromPicker && Platform.OS !== 'ios' && (
        <DateTimePicker
          value={getValidDate(dateFromPickerValue)}
          mode="date"
          display="default"
          onChange={handleDateFromChange}
          minimumDate={filterDateMin}
          maximumDate={filterDateMax}
        />
      )}

      {showDateToPicker && Platform.OS === 'ios' && (
        <MinimizableBottomSheet
          visible={showDateToPicker}
          onClose={() => {
            toPickerForDraftRef.current = false;
            datePickerEditingDraftRef.current = null;
            setShowDateToPicker(false);
            if (reopenAdvancedFilterAfterDatePicker) {
              setReopenAdvancedFilterAfterDatePicker(false);
              setTimeout(() => setShowAdvancedFilterModal(true), 100);
            }
          }}
          title="Select date"
          sheetHeight={320}
          headerRight={() => (
            <TouchableOpacity onPress={handleDateToPickerDone}>
              <Text style={[styles.doneButton, { color: colors.tint }]}>Done</Text>
            </TouchableOpacity>
          )}
        >
          <View style={[styles.pickerModalContent, { backgroundColor: colors.card }]}>
            <DateTimePicker
              value={getValidDate(dateToPickerValue)}
              mode="date"
              display="spinner"
              onChange={handleDateToChange}
              minimumDate={parseLocalDateString(draftCustomDateFrom) ?? filterDateMin}
              maximumDate={filterDateMax}
              style={styles.pickerModalDatePicker}
              textColor={colors.text}
              accentColor={colors.primary}
            />
          </View>
        </MinimizableBottomSheet>
      )}
      {/* To Date - Android: Native calendar */}
      {showDateToPicker && Platform.OS !== 'ios' && (
        <DateTimePicker
          value={getValidDate(dateToPickerValue)}
          mode="date"
          display="default"
          onChange={handleDateToChange}
          minimumDate={parseLocalDateString(draftCustomDateFrom) ?? filterDateMin}
          maximumDate={filterDateMax}
        />
      )}
      <UploadOptionsModal
        visible={uploadSheet.visible}
        expandNonce={uploadSheet.expandNonce}
        isUploading={isUploading}
        onDismiss={dismissUploadModal}
        onFiles={handleFinancialsUploadFromFiles}
        onCamera={handleFinancialsUploadFromCamera}
        onGallery={handleFinancialsUploadFromGallery}
        onLink={handleFinancialsUploadByLink}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  headerButton: { padding: 8, marginTop: 4 },
  toolbar: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  progress: { height: 2 },
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingText: { marginTop: 12, fontSize: 14 },
  periodRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  filterButton: { width: 40, height: 40, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  chipRow: { gap: 8, paddingVertical: 12 },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerText: { fontSize: 15, fontWeight: '500' },
  statusOption: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  statusDot: { width: 10, height: 10, borderRadius: 5 },
  modalLoading: { paddingVertical: 12, alignItems: 'center' },
  filterContent: { padding: 16, paddingBottom: 32, gap: 22 },
  filterSection: { gap: 10 },
  filterTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  filterTitle: { fontSize: 15, fontWeight: '700' },
  fieldRow: { flexDirection: 'row', gap: 10 },
  fieldLabel: { fontSize: 12, fontWeight: '600', marginBottom: 6 },
  field: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, minHeight: 44 },
  dateField: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  filterActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  sheetButton: { flex: 1, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  sheetButtonText: { fontSize: 15, fontWeight: '700' },
  doneButton: { fontSize: 16, fontWeight: '700', paddingHorizontal: 8 },
  pickerModalContent: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pickerModalDatePicker: { width: '100%' },
});
