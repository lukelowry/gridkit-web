import { serve } from '../transport/server.js';
import { open } from './backend.js';

serve(open);
