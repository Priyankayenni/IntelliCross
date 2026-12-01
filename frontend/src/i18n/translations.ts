import type { AppLanguage } from '../types/domain';

export interface TranslationStrings {
  appName: string;
  prototypeBanner: string;
  call108: string;
  call112: string;
  help: string;
  simpleMode: string;
  detailedMode: string;
  navDashboard: string;
  navDetect: string;
  navSound: string;
  navDriver: string;
  navHospital: string;
  navDataStudio: string;
  navModelManager: string;
  navSettings: string;
  switchRole: string;
  listenHelp: string;
  statusOnlineFirebase: string;
  statusLocalDemo: string;
  statusLegacyWs: string;
  pageHelp: Record<string, string>;
}

export const TRANSLATIONS: Record<AppLanguage, TranslationStrings> = {
  en: {
    appName: 'IntelliCross',
    prototypeBanner: 'Prototype, not for real traffic control — signals shown are simulated.',
    call108: 'Call 108 (Ambulance)',
    call112: 'Call 112 (Emergency)',
    help: 'Help',
    simpleMode: 'Simple View',
    detailedMode: 'Detailed View',
    navDashboard: 'Dashboard',
    navDetect: 'Detect',
    navSound: 'Sound',
    navDriver: 'Driver',
    navHospital: 'Hospital',
    navDataStudio: 'Data Studio',
    navModelManager: 'Models',
    navSettings: 'Help & Settings',
    switchRole: 'Switch Role',
    listenHelp: 'Read Help Aloud',
    statusOnlineFirebase: 'Live Sync: Firebase Firestore',
    statusLocalDemo: 'Offline Local Mode (Configure .env for Firebase)',
    statusLegacyWs: 'Legacy FastAPI WebSocket Mode',
    pageHelp: {
      dashboard:
        'This Dashboard shows all active emergency vehicles sorted by urgency, nearby hospitals with emergency bed counts, simulated traffic signals, and live alerts. Tap Call 108 or 112 in any real emergency.',
      detect:
        'Use the Detect page to upload a road photo or video, turn on your camera, or paste an HLS or MJPEG stream link. The app shows boxes around emergency vehicles, a plain reason, and lets you tap Yes or No to improve accuracy.',
      sound:
        'Tap Start Listening to check for siren sounds using your microphone. All audio stays on your device unless you choose Record & Label. Remember: a siren alone gives a warning only, never an automatic route.',
      driver:
        'Driver View shows only your own vehicle: your assigned hospital, estimated travel time, your next turn in large text, and simulated signals ahead. Tap Road Blocked if you need a faster alternate hospital.',
      hospital:
        'Hospital View lets staff see incoming ambulances, adjust available emergency beds with the plus and minus buttons, verify hospital details, and confirm when an ambulance arrives.',
      dataStudio:
        'Data Studio is for Admins to upload photos, videos, and audio, pre-label frames, draw bounding boxes, blur faces and plates, inspect dataset gaps, and export YOLO datasets with data.yaml.',
      modelManager:
        'Model Manager is for Admins to compare trained ONNX models on the Frozen Test Set, promote better models safely, or roll back to the previous model with one tap.',
      settings:
        'Change your language between English, Telugu, and Hindi, adjust text size, turn on voice help, switch between dark and light mode, reduce animations, or change your role.',
    },
  },
  te: {
    appName: 'ఇంటెలిక్రాస్ (IntelliCross)',
    prototypeBanner: 'ప్రోటోటైప్ — నిజమైన ట్రాఫిక్ నియంత్రణకు కాదు (సిగ్నల్స్ నమూనా మాత్రమే).',
    call108: '108 కాల్ (అంబులెన్స్)',
    call112: '112 కాల్ (అత్యవసర)',
    help: 'సహాయం',
    simpleMode: 'సులభ వీక్షణ',
    detailedMode: 'వివరమైన వీక్షణ',
    navDashboard: 'డాష్‌బోర్డ్',
    navDetect: 'గుర్తింపు',
    navSound: 'సైరన్ శబ్దం',
    navDriver: 'డ్రైవర్',
    navHospital: 'ఆసుపత్రి',
    navDataStudio: 'డేటా స్టూడియో',
    navModelManager: 'మోడల్స్',
    navSettings: 'సహాయం & సెట్టింగ్స్',
    switchRole: 'పాత్ర మార్చండి',
    listenHelp: 'సహాయం వినండి',
    statusOnlineFirebase: 'లైవ్ సింక్: Firebase Firestore',
    statusLocalDemo: 'ఆఫ్‌లైన్ లోకల్ మోడ్',
    statusLegacyWs: 'లెగసీ FastAPI మోడ్',
    pageHelp: {
      dashboard:
        'ఈ డాష్‌బోర్డ్‌లో అన్ని అత్యవసర వాహనాలు, సమీప ఆసుపత్రుల బెడ్లు, నమూనా ట్రాఫిక్ సిగ్నల్స్ మరియు హెచ్చరికలు కనిపిస్తాయి. నిజమైన అత్యవసర పరిస్థితిలో 108 లేదా 112 కు కాల్ చేయండి.',
      detect:
        'ఫోటో, వీడియో లేదా కెమెరా ద్వారా అత్యవసర వాహనాలను గుర్తించండి. ఫలితం సరైనదా కాదా అని అవును/కాదు బటన్ నొక్కండి.',
      sound:
        'మైక్రోఫోన్ ద్వారా సైరన్ శబ్దాన్ని తనిఖీ చేయండి. శబ్దం మీ ఫోన్‌లోనే ప్రాసెస్ అవుతుంది. సైరన్ మాత్రమే హెచ్చరిక ఇస్తుంది.',
      driver:
        'డ్రైవర్ పేజీలో మీ వాహనం మార్గం, ఆసుపత్రి చేరే సమయం మరియు తదుపరి మలుపు పెద్ద అక్షరాలలో కనిపిస్తాయి.',
      hospital:
        'ఆసుపత్రి సిబ్బంది వస్తున్న అంబులెన్సులను చూడవచ్చు, అత్యవసర బెడ్ల సంఖ్యను మార్చవచ్చు మరియు రాకను నిర్ధారించవచ్చు.',
      dataStudio: 'అడ్మిన్ డేటా స్టూడియో: చిత్రాలు, వీడియోలు అప్‌లోడ్ చేసి YOLO డేటాసెట్ తయారు చేయండి.',
      modelManager: 'అడ్మిన్ మోడల్ మేనేజర్: మోడల్ స్కోర్లు పోల్చి మెరుగైన మోడల్‌ను ప్రమోట్ చేయండి.',
      settings: 'భాష (English, తెలుగు, हिन्दी), అక్షరాల పరిమాణం, వాయిస్ సహాయం మరియు పాత్రను ఇక్కడ మార్చండి.',
    },
  },
  hi: {
    appName: 'इंटेलीक्रॉस (IntelliCross)',
    prototypeBanner: 'प्रोटोटाइप — वास्तविक ट्रैफ़िक नियंत्रण के लिए नहीं (सिग्नल केवल सिमुलेटेड हैं)।',
    call108: '108 कॉल (एम्बुलेंस)',
    call112: '112 कॉल (आपातकाल)',
    help: 'मदद',
    simpleMode: 'सरल दृश्य',
    detailedMode: 'विस्तृत दृश्य',
    navDashboard: 'डैशबोर्ड',
    navDetect: 'पहचान',
    navSound: 'सायरन ध्वनि',
    navDriver: 'ड्राइवर',
    navHospital: 'अस्पताल',
    navDataStudio: 'डेटा स्टूडियो',
    navModelManager: 'मॉडल्स',
    navSettings: 'मदद और सेटिंग्स',
    switchRole: 'भूमिका बदलें',
    listenHelp: 'मदद सुनें',
    statusOnlineFirebase: 'लाइव सिंक: Firebase Firestore',
    statusLocalDemo: 'ऑफ़लाइन लोकल मोड',
    statusLegacyWs: 'लीगेसी FastAPI मोड',
    pageHelp: {
      dashboard:
        'यह डैशबोर्ड सभी आपातकालीन वाहनों, नजदीकी अस्पतालों के बेड, सिमुलेटेड सिग्नल और अलर्ट दिखाता है। वास्तविक आपातकाल में 108 या 112 पर कॉल करें।',
      detect:
        'फोटो, वीडियो या कैमरा से आपातकालीन वाहन की पहचान करें। परिणाम सही है या नहीं, हाँ/नहीं बटन से बताएं।',
      sound:
        'माइक्रोफोन से सायरन की आवाज़ जांचें। ऑडियो आपके डिवाइस पर ही रहता है। केवल सायरन से चेतावनी मिलती है, स्वतः रूट नहीं बदलता।',
      driver:
        'ड्राइवर व्यू में केवल आपका वाहन, अस्पताल का रास्ता, अनुमानित समय और अगला मोड़ बड़े अक्षरों में दिखता है।',
      hospital:
        'अस्पताल स्टाफ आने वाली एम्बुलेंस देख सकते हैं, इमरजेंसी बेड अपडेट कर सकते हैं और आगमन की पुष्टि कर सकते हैं।',
      dataStudio: 'एडमिन डेटा स्टूडियो: फोटो/वीडियो लेबल करें और YOLO डेटासेट एक्सपोर्ट करें।',
      modelManager: 'एडमिन मॉडल मैनेजर: मॉडल स्कोर की तुलना करें और सुरक्षित रूप से प्रमोट या रोलबैक करें।',
      settings: 'यहाँ भाषा (English, తెలుగు, हिन्दी), टेक्स्ट साइज, वॉइस मदद और अपनी भूमिका बदलें।',
    },
  },
};

export function speakText(text: string, lang: AppLanguage): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang === 'te' ? 'te-IN' : lang === 'hi' ? 'hi-IN' : 'en-IN';
    utter.rate = 0.95;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore if speech synthesis is blocked in sandboxed browser
  }
}
